import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    DELAI_D_UNE_DEMANDE_MS,
    installerLePrechauffage,
    interrompreLePrechauffage,
    noyauDuPrechauffage,
} from '@/Utils/prechauffage'
import { PAGES_GARDEES } from '@/Utils/pagesGardees'

/*
 * Le préchauffage des copies hors ligne (#2048, partie D), seul : un routeur,
 * une écriture et un magasin simulés, pour jouer sous des minuteries
 * simulées son délai de quinze secondes, et ce qui ne le fait jamais partir.
 * Le reste se joue avec le vrai client d'Inertia
 * (`prechauffageAvecInertia.test.js`).
 */

/** Une page d'un compte, telle qu'une réponse complète la donne. */
const pageDe = (url = '/tools', { compte = 7, encryptHistory = true, props = {} } = {}) => ({
    component: 'Tools/Index',
    url,
    version: 'v1',
    encryptHistory,
    props: { auth: { user: compte === null ? null : { id: compte, active_workout: null } }, ...props },
})

let ecouteurs
let purges
let ecriture
let magasin
let appels
let installes

/** Un routeur qui ne fait qu'émettre ce que le test lui dit. */
const routeur = {
    on: (nom, rappel) => {
        ecouteurs.set(nom, rappel)

        return () => ecouteurs.delete(nom)
    },
}

/** La réponse du serveur à une visite : Inertia émet `success`. */
const succes = (page) => ecouteurs.get('success')?.({ detail: { page } })

/** `fetch`, que rien ne fait répondre : seul son signal l'abandonne. */
const demander = (chemin, options) =>
    new Promise((_resoudre, rejeter) => {
        appels.push({ chemin, options })
        options.signal.addEventListener('abort', () => rejeter(new DOMException('aborted', 'AbortError')))
    })

/** Une fenêtre de test : visible, un document venu du réseau. */
const fenetreDe = ({ visibilite = 'visible', navigation = 'navigate', stockage = localStorage } = {}) => ({
    document: { visibilityState: visibilite, querySelector: () => null },
    performance: { getEntriesByType: () => [{ type: navigation }] },
    localStorage: stockage,
})

/** @param {object} [options] */
const installer = (options = {}) => {
    const installe = installerLePrechauffage({
        routeur,
        ecriture,
        magasin,
        fenetre: fenetreDe(),
        pageInitiale: null,
        demander,
        ...options,
    })

    installes.push(installe)

    return installe
}

/** Les microtâches de l'inventaire et de l'attente des écritures. */
const unTour = async () => {
    for (let tour = 0; tour < 10; tour++) {
        await Promise.resolve()
    }
}

beforeEach(() => {
    ecouteurs = new Map()
    purges = new Set()
    appels = []
    installes = []
    localStorage.clear()
    ecriture = { ecrituresFinies: () => Promise.resolve(), garder: vi.fn(), completer: vi.fn() }
    magasin = {
        inventaire: vi.fn(async () => ({
            possible: true,
            raison: null,
            empreinte: 'e1',
            copies: [],
            dernierRejeu: null,
        })),
        oublierLesCopies: vi.fn(async () => true),
        surUnePurge: (rappel) => {
            purges.add(rappel)

            return () => purges.delete(rappel)
        },
    }
})

afterEach(() => {
    installes.forEach((installe) => installe.desinstaller())
    vi.useRealTimers()
    vi.restoreAllMocks()
    localStorage.clear()
})

describe('le préchauffage, seul', () => {
    it('demande le noyau de salle, la séance en cours d’abord, jamais une séance close ni une adresse à paramètre', () => {
        const fixes = PAGES_GARDEES.filter((page) => !page.chemin.includes('{')).map((page) => page.chemin)
        const enCours = { ...pageDe(), props: { auth: { user: { id: 7, active_workout: { id: 12 } } } } }

        expect(noyauDuPrechauffage(pageDe())).toEqual(fixes)
        expect(noyauDuPrechauffage(enCours)).toEqual(['/workouts/12', ...fixes])
    })

    it('abandonne une demande restée sans réponse au bout de quinze secondes, et s’arrête là', async () => {
        vi.useFakeTimers()
        installer()

        succes(pageDe())
        await unTour()

        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])

        await vi.advanceTimersByTimeAsync(DELAI_D_UNE_DEMANDE_MS - 1)
        expect(appels[0].options.signal.aborted).toBe(false)

        await vi.advanceTimersByTimeAsync(1)
        expect(appels[0].options.signal.aborted).toBe(true)

        await unTour()
        await vi.advanceTimersByTimeAsync(DELAI_D_UNE_DEMANDE_MS)

        expect(appels).toHaveLength(1)
        expect(ecriture.garder).not.toHaveBeenCalled()
    })

    it.each([
        ['une page sans compte', pageDe('/tools', { compte: null })],
        ['un historique en clair', pageDe('/tools', { encryptHistory: false })],
        ['une copie montrée hors ligne', pageDe('/tools', { props: { horsLigne: { copieDu: 1, raison: 'reseau' } } })],
        ['une réponse sans page', null],
    ])('ne part pas pour %s', async (_cas, page) => {
        installer()

        succes(page)
        await unTour()

        expect(magasin.inventaire).not.toHaveBeenCalled()
        expect(appels).toEqual([])
    })

    it('part aussi sous les parcours navigateur, ses demandes marquées ne touchant pas à la session', async () => {
        installer()

        succes(pageDe('/tools', { props: { is_testing: true } }))
        await unTour()

        expect(magasin.inventaire).toHaveBeenCalledOnce()
        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])
        expect(appels[0].options.headers['X-Copies-Hors-Ligne']).toBe('prechauffage')
    })

    it('ne part pas quand la page est cachée', async () => {
        installer({ fenetre: fenetreDe({ visibilite: 'hidden' }) })

        succes(pageDe())
        await unTour()

        expect(magasin.inventaire).not.toHaveBeenCalled()
        expect(appels).toEqual([])
    })

    it('ne part pas sans écriture des copies, ni quand le magasin ne peut rien écrire pour ce compte', async () => {
        installer({ ecriture: null })
        succes(pageDe())
        installes.pop().desinstaller()

        magasin.inventaire.mockResolvedValue({ possible: false, raison: 'sans-cle', empreinte: null, copies: [] })
        installer()
        succes(pageDe())
        await unTour()

        expect(magasin.inventaire).toHaveBeenCalledTimes(1)
        expect(appels).toEqual([])
    })

    it('part de la page initiale venue du réseau, et non d’un document rouvert par Retour ou Avance', async () => {
        installer({ pageInitiale: pageDe(), fenetre: fenetreDe({ navigation: 'back_forward' }) })
        await unTour()

        expect(appels).toEqual([])

        installer({ pageInitiale: pageDe() })
        await unTour()

        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])
    })

    it('ne part pas deux fois à la fois, et une purge, ici ou dans un autre onglet, l’interrompt', async () => {
        const prechauffage = installer()

        succes(pageDe())
        succes(pageDe('/profile'))
        await unTour()

        expect(magasin.inventaire).toHaveBeenCalledTimes(1)
        expect(appels).toHaveLength(1)

        purges.forEach((prevenir) => prevenir())
        await prechauffage.fini()

        expect(appels[0].options.signal.aborted).toBe(true)
        expect(appels).toHaveLength(1)
    })

    it('interrompreLePrechauffage, ce qu’appelle la déconnexion, interrompt le préchauffage installé', async () => {
        const prechauffage = installer()

        succes(pageDe())
        await unTour()
        interrompreLePrechauffage()
        await prechauffage.fini()

        expect(appels[0].options.signal.aborted).toBe(true)
        expect(appels).toHaveLength(1)
    })

    it('sur la fin de la session, ne se dit fini qu’une fois les copies oubliées', async () => {
        let oublier = () => {}
        magasin.empreinteDuTemoin = vi.fn(async () => null)
        magasin.oublierLesCopies = vi.fn(
            () =>
                new Promise((resoudre) => {
                    oublier = () => resoudre(true)
                }),
        )
        const installe = installer({
            demander: (chemin, options) => {
                appels.push({ chemin, options })

                // Le serveur dit la fin de la session, et efface le témoin.
                return Promise.resolve(new Response(null, { status: 401 }))
            },
        })

        succes(pageDe())
        await vi.waitUntil(() => magasin.oublierLesCopies.mock.calls.length === 1)

        let fini = false
        installe.fini().then(() => (fini = true))
        await unTour()

        // Le magasin oublie encore : qui attend le préchauffage attend aussi l'oubli.
        expect(fini).toBe(false)

        oublier()
        await vi.waitUntil(() => fini)

        expect(magasin.oublierLesCopies).toHaveBeenCalledWith({ fermerLEtat: false, fermerAussi: 'e1' })
        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])
    })

    it('ne lève jamais vers la page, même quand l’inventaire ou le stockage se refusent', async () => {
        const rejets = []
        const relais = (raison) => rejets.push(raison)
        process.on('unhandledRejection', relais)

        magasin.inventaire.mockRejectedValueOnce(new Error('IndexedDB refusé'))
        const prechauffage = installer()
        succes(pageDe())
        await prechauffage.fini()

        const refuse = { getItem: () => null, setItem: () => {} }
        vi.spyOn(refuse, 'getItem').mockImplementation(() => {
            throw new DOMException('refusé', 'SecurityError')
        })
        vi.spyOn(refuse, 'setItem').mockImplementation(() => {
            throw new DOMException('quota', 'QuotaExceededError')
        })
        installes.pop().desinstaller()
        installer({ fenetre: fenetreDe({ stockage: refuse }) })
        succes(pageDe())
        await unTour()
        await new Promise((resoudre) => setTimeout(resoudre, 0))
        process.off('unhandledRejection', relais)

        expect(rejets).toEqual([])
        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])
    })

    it('désinstallé, ne part plus et n’écoute plus', async () => {
        installer().desinstaller()
        installes.pop()

        expect(ecouteurs.size).toBe(0)
        expect(purges.size).toBe(0)
        expect(appels).toEqual([])
    })
})

/** Une réponse d'Inertia, telle que le serveur la rend. */
const reponseInertia = (page) =>
    new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'x-inertia': 'true', 'content-type': 'application/json' },
    })

/** Une page d'accueil, qu'une demande du noyau rend complète, avec ses props différées si `differees`. */
const accueil = ({ differees = true, version = 'v1' } = {}) => ({
    ...pageDe('/dashboard', { props: { stats: undefined } }),
    component: 'Dashboard',
    version,
    ...(differees ? { deferredProps: { default: ['stats'] } } : {}),
})

const attendre = (ms) => new Promise((resoudre) => setTimeout(resoudre, ms))

describe('le préchauffage, demande par demande', () => {
    it('demande sans version quand la page n’en porte pas, et se passe des props différées qu’elle n’annonce pas', async () => {
        const demandes = []
        const prechauffage = installer({
            demander: async (chemin, options) => {
                demandes.push({ chemin, options })

                return chemin === '/dashboard'
                    ? reponseInertia(accueil({ differees: false }))
                    : new Response(null, { status: 404 })
            },
        })

        succes({ ...pageDe(), version: undefined })
        await prechauffage.fini()

        expect(demandes[0].chemin).toBe('/dashboard')
        expect(demandes[0].options.headers).not.toHaveProperty('X-Inertia-Version')
        expect(ecriture.garder).toHaveBeenCalledOnce()
        expect(ecriture.completer).not.toHaveBeenCalled()
    })

    it('s’arrête quand la demande des props différées échoue, et continue quand le serveur l’ignore', async () => {
        const reponses = []
        const demander = (reponsePartielle) => async (chemin, options) => {
            reponses.push({ chemin, partielle: options.headers['X-Inertia-Partial-Component'] })

            if (options.headers['X-Inertia-Partial-Component'] !== undefined) {
                return reponsePartielle()
            }

            return chemin === '/dashboard' ? reponseInertia(accueil()) : new Response(null, { status: 404 })
        }

        const quiEchoue = installer({ demander: demander(() => Promise.reject(new TypeError('réseau perdu'))) })

        succes(pageDe())
        await quiEchoue.fini()

        expect(reponses.filter(({ partielle }) => partielle === undefined)).toHaveLength(1)
        expect(reponses).toHaveLength(2)
        expect(ecriture.completer).not.toHaveBeenCalled()

        installes.pop().desinstaller()
        localStorage.clear()
        reponses.length = 0

        const quiIgnore = installer({ demander: demander(async () => new Response(null, { status: 404 })) })

        succes(pageDe())
        await quiIgnore.fini()

        expect(reponses.length).toBeGreaterThan(2)
        expect(ecriture.completer).not.toHaveBeenCalled()
    })

    it('demande par le fetch de sa fenêtre quand on ne lui en donne pas', async () => {
        const fetchDeLaFenetre = vi.fn(() => new Promise(() => {}))

        installer({ demander: undefined, fenetre: { ...fenetreDe(), fetch: fetchDeLaFenetre } })
        succes(pageDe())
        await unTour()

        expect(fetchDeLaFenetre).toHaveBeenCalledWith('/dashboard', expect.objectContaining({ method: 'GET' }))
    })

    it('part quand la fenêtre n’a pas de stockage, ou quand l’y accéder lève', async () => {
        const { localStorage: _stockage, ...sansStockage } = fenetreDe()

        installer({ fenetre: sansStockage })
        succes(pageDe())
        await unTour()
        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])

        installes.pop().desinstaller()
        appels.length = 0

        const quiRefuse = {
            ...sansStockage,
            get localStorage() {
                throw new DOMException('refusé', 'SecurityError')
            },
        }

        installer({ fenetre: quiRefuse })
        succes(pageDe())
        await unTour()
        expect(appels.map((appel) => appel.chemin)).toEqual(['/dashboard'])
    })

    it('ne demande rien quand il est interrompu avant l’inventaire', async () => {
        let finir
        const finies = new Promise((resoudre) => {
            finir = resoudre
        })

        ecriture.ecrituresFinies = () => finies
        const prechauffage = installer()

        succes(pageDe())
        await unTour()
        prechauffage.interrompre()
        finir()
        await prechauffage.fini()

        expect(magasin.inventaire).not.toHaveBeenCalled()
        expect(appels).toEqual([])
    })
})

describe('la redemande de la séance en cours après un rejeu', () => {
    const SEANCE = { ...pageDe('/tools'), props: { auth: { user: { id: 7, active_workout: { id: 12 } } } } }

    const fenetreEcoutee = () => Object.assign(new EventTarget(), fenetreDe())

    const rejouer = (fenetre) =>
        fenetre.dispatchEvent(new CustomEvent('sync:replayed', { detail: { url: '/api/v1/sets/3' } }))

    it('ne demande rien quand le magasin ne peut rien écrire pour ce compte', async () => {
        magasin.inventaire.mockResolvedValue({ possible: false, raison: 'sans-cle', empreinte: null, copies: [] })
        const fenetre = fenetreEcoutee()
        const prechauffage = installer({ fenetre, delaiDeLaRedemande: 1 })

        succes(SEANCE)
        await prechauffage.fini()
        magasin.inventaire.mockClear()
        rejouer(fenetre)
        await attendre(30)
        await prechauffage.fini()

        expect(magasin.inventaire).toHaveBeenCalledOnce()
        expect(appels).toEqual([])
    })

    it('ne demande rien quand elle est interrompue avant l’inventaire', async () => {
        let finir
        const finies = new Promise((resoudre) => {
            finir = resoudre
        })

        ecriture.ecrituresFinies = () => finies
        const fenetre = fenetreEcoutee()
        const prechauffage = installer({ fenetre, delaiDeLaRedemande: 1 })

        succes(SEANCE)
        rejouer(fenetre)
        await attendre(30)
        prechauffage.interrompre()
        finir()
        await attendre(10)
        await prechauffage.fini()

        expect(magasin.inventaire).not.toHaveBeenCalled()
        expect(appels).toEqual([])
    })

    it('ne lève jamais vers la page quand la redemande échoue', async () => {
        const rejets = []
        const relais = (raison) => rejets.push(raison)
        process.on('unhandledRejection', relais)

        magasin.inventaire.mockRejectedValue(new Error('IndexedDB refusé'))
        const fenetre = fenetreEcoutee()
        const prechauffage = installer({ fenetre, delaiDeLaRedemande: 1 })

        succes(SEANCE)
        await prechauffage.fini()
        rejouer(fenetre)
        await attendre(30)
        await prechauffage.fini()
        process.off('unhandledRejection', relais)

        expect(rejets).toEqual([])
    })

    it('ne la redemande pas tant que la page affichée est celle de la séance, même après une navigation sans page', async () => {
        const fenetre = fenetreEcoutee()
        const prechauffage = installer({
            fenetre,
            delaiDeLaRedemande: 1,
            demander: async () => new Response(null, { status: 404 }),
        })

        succes(SEANCE)
        await prechauffage.fini()
        magasin.inventaire.mockClear()

        ecouteurs.get('navigate')({ detail: { page: { url: '/workouts/12' } } })
        ecouteurs.get('navigate')({ detail: {} })
        rejouer(fenetre)
        await attendre(30)
        await prechauffage.fini()

        expect(magasin.inventaire).not.toHaveBeenCalled()
    })
})

describe('le débranchement du préchauffage', () => {
    it('se désinstalle deux fois sans erreur, et quand rien ne rend d’arrêt', () => {
        magasin.surUnePurge = () => undefined
        const prechauffage = installerLePrechauffage({
            routeur: { on: () => undefined },
            ecriture,
            magasin,
            fenetre: fenetreDe(),
            pageInitiale: null,
            demander,
        })

        prechauffage.desinstaller()

        expect(() => prechauffage.desinstaller()).not.toThrow()
    })
})
