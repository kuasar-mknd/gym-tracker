import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
    A_VENIR,
    COMPTE,
    chargerSyncService,
    horodatageRecent,
    poserLaPage,
    retirerLesEcouteursDuService,
} from './fileHorsLigne'
import { nouvelleCleDIdempotence } from '@/Utils/SyncService'
import { classifySyncError, SYNC_OFFLINE } from '@/Utils/syncErrors'

/*
 * Les bords de la file hors ligne que `syncService.test.js` ne joue pas : une
 * entrée que le stockage a abîmée, un canal ou un verrou que le navigateur
 * refuse, une annonce d'un autre onglet qui n'a pas la forme attendue, un
 * serveur qui répond de travers. Chaque cas dit ce que la file fait alors,
 * pas comment elle le fait.
 */

const request = vi.fn()

vi.mock('@/Utils/http', () => ({ http: (...args) => request(...args) }))

const entree = (id, extras = {}) => ({
    method: 'patch',
    url: '/api/v1/sets/1',
    data: { weight: 100 },
    id,
    timestamp: horodatageRecent(),
    compte: COMPTE,
    ...extras,
})

const chargé = async (options) => {
    const service = await chargerSyncService(options)
    await service.pending

    return service
}

const fileStockee = () => JSON.parse(localStorage.getItem('offline_sync_queue') ?? '[]')
const refusStockes = () => JSON.parse(localStorage.getItem('offline_sync_failed') ?? '[]')
const poserLaFile = (...entrees) => localStorage.setItem('offline_sync_queue', JSON.stringify(entrees))
const sansReseau = () => Promise.reject({ code: 'ERR_NETWORK', request: {} })

beforeEach(() => {
    localStorage.clear()
    request.mockReset()
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete navigator.locks
    localStorage.clear()
    poserLaPage(null)
    retirerLesEcouteursDuService()
})

describe('une entrée que le stockage a abîmée', () => {
    it('classe refusée une adresse qui n’en est pas une, sans l’envoyer, et vide la suite', async () => {
        poserLaFile(entree('invalide', { url: 'http://[' }), entree('saine', { url: '/api/v1/sets/3' }))
        request.mockResolvedValue({ data: {} })

        const service = await chargé()

        expect(request.mock.calls.map(([config]) => config.url)).toEqual(['/api/v1/sets/3'])
        expect(service.enAttente()).toBe(0)
        expect(refusStockes().map(({ id }) => id)).toEqual(['invalide'])
    })

    it('rejoue une entrée sans méthode comme une lecture : ce n’est pas une création à annuler', async () => {
        const sansMethode = entree('sans-methode', { url: '/api/v1/ping' })
        delete sansMethode.method
        poserLaFile(sansMethode)
        request.mockResolvedValue({ data: {} })

        const service = await chargé()

        expect(request).toHaveBeenCalledTimes(1)
        expect(request.mock.calls[0][0].url).toBe('/api/v1/ping')
        expect(service.enAttente()).toBe(0)
        expect(refusStockes()).toEqual([])
    })

    it('date de maintenant celles qui ne disent pas quand elles ont été faites, et garde la date des autres', async () => {
        const datee = entree('datee')
        poserLaFile(datee, entree('illisible', { timestamp: 'pas une date' }))
        request.mockImplementation(sansReseau)

        await chargé()

        const [gardee, redatee] = fileStockee()

        expect(gardee.timestamp).toBe(datee.timestamp)
        expect(Number.isNaN(Date.parse(redatee.timestamp))).toBe(false)
        expect(Date.parse(redatee.timestamp)).toBeGreaterThan(Date.parse(datee.timestamp))
    })

    it('rejoue une création sans charge sans rien rattraper quand le serveur rend une ligne', async () => {
        poserLaFile({
            method: 'post',
            url: '/api/v1/sets',
            id: 'sans-charge',
            timestamp: horodatageRecent(),
            compte: COMPTE,
            ajusterPar: `/api/v1/sets/${A_VENIR}`,
        })
        request.mockResolvedValue({ data: { data: { id: 5, reps: 8 } } })

        const service = await chargé()

        expect(request).toHaveBeenCalledTimes(1)
        expect(service.enAttente()).toBe(0)
    })
})

describe('la file sans les facilités du navigateur', () => {
    it('se vide quand le navigateur refuse d’ouvrir son canal', async () => {
        vi.stubGlobal(
            'BroadcastChannel',
            class {
                constructor() {
                    throw new DOMException('refusé', 'SecurityError')
                }
            },
        )
        poserLaFile(entree('q1'))
        request.mockResolvedValue({ data: {} })
        const rejeux = vi.fn()
        window.addEventListener('sync:replayed', rejeux)

        const service = await chargé()

        window.removeEventListener('sync:replayed', rejeux)

        expect(service.enAttente()).toBe(0)
        expect(rejeux).toHaveBeenCalledTimes(1)
    })

    it('tire une clé d’idempotence sans crypto.randomUUID, et jamais la même deux fois', async () => {
        const service = await chargé()
        vi.stubGlobal('crypto', {})
        request.mockResolvedValue({ data: {} })

        await service.post('/api/v1/sets', { reps: 8 })
        await service.post('/api/v1/sets', { reps: 8 })

        const [premiere, seconde] = request.mock.calls.map(([config]) => config.headers['Idempotency-Key'])

        expect(premiere).toMatch(/^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+$/)
        expect(seconde).toMatch(/^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+$/)
        expect(seconde).not.toBe(premiere)
        expect(nouvelleCleDIdempotence()).toMatch(/^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+$/)
    })

    it('envoie sans compter comme une écriture une requête qui ne dit pas sa méthode', async () => {
        const service = await chargé()
        request.mockResolvedValue({ data: { ok: true } })

        await expect(service.request({ url: '/api/v1/ping' })).resolves.toEqual({ data: { ok: true } })

        expect(request.mock.calls[0][0]).toMatchObject({ url: '/api/v1/ping' })
        expect(service.enAttente()).toBe(0)
    })

    it('se vide quand le navigateur refuse le verrou lui-même, comme sans Web Locks', async () => {
        const demandes = []
        Object.defineProperty(navigator, 'locks', {
            configurable: true,
            value: {
                request: (nom) => {
                    demandes.push(nom)

                    return Promise.reject(new DOMException('document sans origine', 'SecurityError'))
                },
            },
        })
        poserLaFile(entree('q1'), entree('q2', { url: '/api/v1/sets/2' }))
        request.mockResolvedValue({ data: {} })

        const service = await chargé()

        expect(demandes).toEqual(['gym-tracker:vidage-de-la-file'])
        expect(request).toHaveBeenCalledTimes(2)
        expect(service.enAttente()).toBe(0)
    })

    it('ne laisse pas un vidage tombé empêcher le suivant, et dit au demandeur qu’il est tombé', async () => {
        const service = await chargé()
        const verrou = {}

        Object.defineProperty(navigator, 'locks', {
            configurable: true,
            value: { request: (nom, options, rappel) => rappel(verrou) },
        })

        const panne = new Error('le stockage a cédé en plein vidage')
        const vidage = vi.spyOn(service, 'viderLaFile').mockRejectedValueOnce(panne)

        await expect(service.processQueue()).rejects.toBe(panne)

        vidage.mockRestore()
        service.addToQueue({ method: 'patch', url: '/api/v1/sets/9', data: { reps: 3 } })
        request.mockResolvedValue({ data: {} })

        await service.processQueue()

        expect(request.mock.calls.map(([config]) => config.url)).toEqual(['/api/v1/sets/9'])
        expect(service.enAttente()).toBe(0)
    })
})

describe('l’attente des écritures', () => {
    it.each(['attendreLesEcritures', 'attendreLesEcrituresDirectes'])(
        '%s attend aussi l’écriture qui part pendant sa dernière tâche',
        async (methode) => {
            vi.useFakeTimers()
            const service = await chargé()
            let repondre
            request.mockImplementation(() => new Promise((resoudre) => (repondre = resoudre)))

            let fini = false
            const attente = service[methode]().then(() => {
                fini = true
            })

            // L'attente n'a plus rien en vol : elle laisse passer une tâche avant de conclure.
            while (vi.getTimerCount() === 0) {
                await Promise.resolve()
            }

            const ecriture = service.patch('/api/v1/sets/4', { weight: 70 })

            await vi.advanceTimersByTimeAsync(0)

            expect(service.ecrituresEnCours()).toBe(1)
            expect(fini).toBe(false)

            repondre({ data: {} })
            await ecriture
            await vi.advanceTimersByTimeAsync(10)
            await attente

            expect(fini).toBe(true)
            expect(service.ecrituresEnCours()).toBe(0)
        },
    )
})

describe('ce qu’un autre onglet annonce par le canal', () => {
    it.each([
        ['sans type', {}],
        ['d’un type inconnu', { type: 'inconnu' }],
        ['d’une annonce que la file ne relaie pas', { type: 'annonce', evenement: 'sync:inconnu', compte: COMPTE }],
        ['vide', null],
    ])('ignore un message %s', async (_forme, message) => {
        const service = await chargé()
        const ecoute = vi.fn()
        ;['sync:inconnu', 'sync:replayed', 'sync:failed', 'sync:retired', 'sync:queued'].forEach((evenement) =>
            window.addEventListener(evenement, ecoute),
        )

        service.recevoir(message)

        ;['sync:inconnu', 'sync:replayed', 'sync:failed', 'sync:retired', 'sync:queued'].forEach((evenement) =>
            window.removeEventListener(evenement, ecoute),
        )

        expect(ecoute).not.toHaveBeenCalled()
        expect(service.rejeuxDepuisLaDerniereVisite).toBe(0)
    })

    it.each([
        ['nulle', null],
        ['une chaîne', 'refusée'],
    ])('relaie une annonce dont la charge est %s, sans rien en retenir', async (_forme, detail) => {
        const service = await chargé()
        const annonces = []
        const noter = (evenement) => annonces.push(evenement.detail)
        window.addEventListener('sync:replayed', noter)

        service.recevoir({ type: 'annonce', evenement: 'sync:replayed', compte: COMPTE, detail })

        window.removeEventListener('sync:replayed', noter)

        expect(annonces).toEqual([{ relaye: true }])
        expect(service.rejeuxDepuisLaDerniereVisite).toBe(1)
    })
})

describe('une écriture directe et ce qui change pendant qu’elle attend', () => {
    it('ne met pas en file la nouvelle tentative d’un 429 quand le compte a quitté l’appareil entre-temps', async () => {
        vi.useFakeTimers()
        const service = await chargé()
        request
            .mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '1' } } })
            .mockImplementationOnce(sansReseau)

        const resultat = service.patch('/api/v1/sets/3', { weight: 90 }).then(
            () => null,
            (erreur) => erreur,
        )

        await vi.advanceTimersByTimeAsync(500)
        service.oublierLeCompte(COMPTE)
        await vi.advanceTimersByTimeAsync(500)

        const echec = await resultat

        expect(request).toHaveBeenCalledTimes(2)
        expect(echec).toMatchObject({ nonGardee: true })
        expect(classifySyncError(echec)).not.toBe(SYNC_OFFLINE)
        expect(fileStockee()).toEqual([])
    })

    it('prévient d’une session expirée même quand un autre onglet a retiré l’écriture pendant son vol', async () => {
        poserLaFile(entree('q1'))
        request.mockImplementation(() => {
            // L'autre onglet l'a retirée de son écran pendant qu'elle volait.
            localStorage.setItem('offline_sync_queue', '[]')

            return Promise.reject({ response: { status: 401 } })
        })
        const annonces = []
        const noter = (evenement) => annonces.push(evenement.detail)
        window.addEventListener('sync:auth-required', noter)

        const service = await chargé()

        window.removeEventListener('sync:auth-required', noter)

        expect(request).toHaveBeenCalledTimes(1)
        expect(annonces).toEqual([{ url: '/api/v1/sets/1', status: 401, pending: 0, refusee: false }])
        expect(service.enAttente()).toBe(0)
    })

    it('attend l’heure demandée, ou la sienne quand le Retry-After n’est ni un nombre ni une date', async () => {
        vi.useFakeTimers()
        poserLaFile({ ...entree('q1'), method: 'post', url: '/api/v1/sets', data: { reps: 5 } })
        request
            .mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': 'bientôt' } } })
            .mockResolvedValue({ data: {} })

        const service = await chargé()
        expect(request).toHaveBeenCalledTimes(1)

        await vi.advanceTimersByTimeAsync(4999)
        expect(request).toHaveBeenCalledTimes(1)

        await vi.advanceTimersByTimeAsync(1)
        await service.pending

        expect(request).toHaveBeenCalledTimes(2)
        expect(service.enAttente()).toBe(0)
    })

    it('ne supprime rien quand la création retirée de l’écran n’a rien produit au rejeu', async () => {
        poserLaFile({
            ...entree('q1'),
            method: 'post',
            url: '/api/v1/sets',
            tentee: true,
            aAnnuler: `/api/v1/sets/${A_VENIR}`,
        })
        request.mockResolvedValue({ data: {} })

        const service = await chargé()

        expect(request).toHaveBeenCalledTimes(1)
        expect(service.enAttente()).toBe(0)
        expect(refusStockes()).toEqual([])
    })
})

describe('le lancement d’un modèle que la page décrit de travers', () => {
    const ROUTES = {
        'api.v1.workouts.store': '/api/v1/workouts',
        'api.v1.workout-lines.store': '/api/v1/workout-lines',
        'api.v1.sets.store': '/api/v1/sets',
    }

    beforeEach(() => {
        vi.stubGlobal('route', (nom, parametres) =>
            nom === 'api.v1.sets.update' ? `/api/v1/sets/${parametres.set}` : ROUTES[nom],
        )
    })

    it('ne met en file que la séance quand les lignes ne sont pas une liste', async () => {
        const service = await chargé()

        service.mettreEnFileLaSeanceDUnModele({ cle: 'k', started_at: '2026-01-01T08:00:00.000Z', lignes: null })

        expect(fileStockee().map((entree) => entree.url)).toEqual(['/api/v1/workouts'])
    })

    it('met en file une ligne sans exercice ni rang, et une série sans répétitions ni poids', async () => {
        const service = await chargé()

        service.mettreEnFileLaSeanceDUnModele({
            cle: 'k',
            started_at: '2026-01-01T08:00:00.000Z',
            lignes: [
                { cle: 'ligne-sans-rien' },
                { exercise: { id: 9 }, order: 'premier', cle: 'ligne-9', series: [{ cle: 'serie-vide' }] },
            ],
        })

        const [, sansRien, ligne9, serie] = fileStockee()

        expect(sansRien.data).toEqual({ workout_id: { enAttenteDe: expect.any(String) } })
        expect(sansRien.contexte).toEqual({ exercice: { name: null, type: null } })
        expect(ligne9.data).not.toHaveProperty('order')
        expect(serie.data).toMatchObject({ reps: null, weight: null, is_warmup: false, is_completed: false })
    })
})

describe('les refus que l’écran dit ou oublie', () => {
    const refus = (id, extras = {}) => ({ ...entree(id), status: 422, ...extras })

    const poserLesRefus = (...liste) => localStorage.setItem('offline_sync_failed', JSON.stringify(liste))

    /** Ce que le service écrit dans le stockage des refus pendant `action`. */
    const ecrituresDesRefus = (action) => {
        const ecriture = vi.spyOn(Storage.prototype, 'setItem')

        action()

        const ecrites = ecriture.mock.calls.filter(([cle]) => cle === 'offline_sync_failed')
        ecriture.mockRestore()

        return ecrites
    }

    it('oublie ceux que l’écran a dits, et eux seuls', async () => {
        poserLesRefus(refus('r1'), refus('r2'))
        const service = await chargé()

        service.oublierDesRefus(['r1'])

        expect(refusStockes().map(({ id }) => id)).toEqual(['r2'])
    })

    it.each([
        ['aucun identifiant', []],
        ['un identifiant qu’aucun refus ne porte', ['inconnu']],
    ])('n’écrit rien quand on oublie %s', async (_forme, identifiants) => {
        poserLesRefus(refus('r1'))
        const service = await chargé()

        const ecrites = ecrituresDesRefus(() => service.oublierDesRefus(identifiants))

        expect(ecrites).toEqual([])
        expect(refusStockes().map(({ id }) => id)).toEqual(['r1'])
    })

    it('n’oublie rien sans compte connecté', async () => {
        poserLesRefus(refus('r1'))
        const service = await chargé({ compte: null })

        const ecrites = ecrituresDesRefus(() => service.oublierDesRefus(['r1']))

        expect(ecrites).toEqual([])
        expect(refusStockes().map(({ id }) => id)).toEqual(['r1'])
    })

    it('note qu’un refus a été dit, une seule fois', async () => {
        poserLesRefus(refus('r1'), refus('r2'))
        const service = await chargé()

        service.noterLesRefusAnnonces(['r1'])

        expect(refusStockes().map(({ id, annonce }) => [id, annonce])).toEqual([
            ['r1', true],
            ['r2', undefined],
        ])
    })

    it.each([
        ['aucun identifiant', []],
        ['un identifiant qu’aucun refus ne porte', ['inconnu']],
        ['un refus déjà dit', ['r1']],
    ])('n’écrit rien quand on note %s', async (_forme, identifiants) => {
        poserLesRefus(refus('r1', { annonce: true }))
        const service = await chargé()

        const ecrites = ecrituresDesRefus(() => service.noterLesRefusAnnonces(identifiants))

        expect(ecrites).toEqual([])
    })

    it('ne note rien sans compte connecté', async () => {
        poserLesRefus(refus('r1'))
        const service = await chargé({ compte: null })

        const ecrites = ecrituresDesRefus(() => service.noterLesRefusAnnonces(['r1']))

        expect(ecrites).toEqual([])
        expect(refusStockes()[0].annonce).toBeUndefined()
    })
})
