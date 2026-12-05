import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    ATTENTE_DES_ENTREES_EN_MS,
    LIMITE_PAR_PAGE,
    SEUIL_EN_MS,
    envoyerParFetch,
    installerLeRapporteurDeNavigationsLentes,
} from '@/Utils/rapporteurDeNavigationsLentes'

/*
 * Le rapporteur des navigations lentes sur une fenêtre et un routeur
 * simulés : jsdom n'a ni entrées `PerformanceResourceTiming` ni images
 * peintes. Les images sont rendues sur-le-champ (`requestAnimationFrame`
 * rappelle aussitôt), l'horloge avance à la main.
 */

const ORIGINE = 'https://gym.example.org'

const routeurSimule = () => {
    const ecouteurs = new Map()

    return {
        on(type, rappel) {
            ecouteurs.set(type, [...(ecouteurs.get(type) ?? []), rappel])

            return () =>
                ecouteurs.set(
                    type,
                    (ecouteurs.get(type) ?? []).filter((autre) => autre !== rappel),
                )
        },
        emettre(type, detail) {
            for (const rappel of ecouteurs.get(type) ?? []) {
                rappel({ detail })
            }
        },
        nombreDEcouteurs: () => [...ecouteurs.values()].reduce((total, liste) => total + liste.length, 0),
    }
}

/** Une fenêtre réduite à ce que le rapporteur lit, et une horloge à régler. */
const fenetreSimulee = ({ entreesDeRessources = [], entreesDeNavigation = [], navigator = {}, document = {} } = {}) => {
    const etat = { maintenant: 0, ressources: entreesDeRessources, delaiDePeinture: 0 }
    const ecouteursDuDocument = new Map()

    const fenetre = {
        location: { origin: ORIGINE, href: `${ORIGINE}/seances` },
        document: {
            hidden: false,
            addEventListener: (type, rappel) => ecouteursDuDocument.set(type, rappel),
            removeEventListener: (type) => ecouteursDuDocument.delete(type),
            ...document,
        },
        performance: {
            now: () => etat.maintenant,
            getEntriesByType: (type) => (type === 'navigation' ? entreesDeNavigation : etat.ressources),
            getEntriesByName: (nom) => etat.ressources.filter((entree) => entree.name === nom),
        },
        navigator: { onLine: true, serviceWorker: { controller: {} }, ...navigator },
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (rappel) => {
            etat.maintenant += etat.delaiDePeinture
            rappel()
        },
        setTimeout: (rappel, delai) => setTimeout(rappel, delai),
    }

    return {
        fenetre,
        etat,
        avancer: (ms) => {
            etat.maintenant += ms
        },
        masquer: () => {
            fenetre.document.hidden = true
            ecouteursDuDocument.get('visibilitychange')?.()
        },
        ecouteursDuDocument,
    }
}

/** Une visite au premier plan, de son `before` à son `navigate`, durée comprise. */
const visiter = (
    routeur,
    simulee,
    { id, adresse = '/stats', composant = 'Stats/Index', duree, visite = {}, props = {} },
) => {
    routeur.emettre('before', { visit: { id, url: new URL(adresse, ORIGINE), ...visite } })
    simulee.avancer(duree)
    routeur.emettre('navigate', { page: { component: composant, props }, type: 'visit', visitId: id })
}

const monter = (options = {}) => {
    const simulee = fenetreSimulee(options)
    const routeur = routeurSimule()
    const envoyer = vi.fn().mockResolvedValue({ ok: true })
    const rapporteur = installerLeRapporteurDeNavigationsLentes({ routeur, fenetre: simulee.fenetre, envoyer })

    return { ...simulee, routeur, envoyer, rapporteur }
}

const laisserPartir = async () => {
    await vi.advanceTimersByTimeAsync(ATTENTE_DES_ENTREES_EN_MS)
}

beforeEach(() => {
    vi.useFakeTimers()
    globalThis.route = (nom) => `/${nom}`
    document.head.innerHTML = '<meta name="csrf-token" content="jeton" />'
})

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('le seuil', () => {
    it('rapporte une visite qui dure le seuil, avec ses phases', async () => {
        const { routeur, envoyer, avancer, etat } = monter()

        avancer(5000)
        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        etat.ressources = [
            {
                name: `${ORIGINE}/stats`,
                initiatorType: 'xmlhttprequest',
                startTime: 5000,
                workerStart: 5040.4,
                connectStart: 5050,
                connectEnd: 5090,
                requestStart: 5100,
                responseStart: 5160.6,
                responseEnd: 5170,
                serverTiming: [{ name: 'app', duration: 55, description: '' }],
            },
            {
                name: `${ORIGINE}/build/assets/Index-abc.js`,
                initiatorType: 'script',
                startTime: 5200,
                responseEnd: 7400,
            },
            {
                name: `${ORIGINE}/build/assets/Index-abc.css`,
                initiatorType: 'link',
                startTime: 5200,
                responseEnd: 5600,
            },
            { name: 'https://cdn.example.net/build/x.js', initiatorType: 'script', startTime: 5300, responseEnd: 5400 },
            { name: `${ORIGINE}/api/v1/ping`, initiatorType: 'fetch', startTime: 5300, responseEnd: 5400 },
        ]
        avancer(SEUIL_EN_MS + 1660)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
        expect(envoyer).toHaveBeenCalledWith({
            type: 'visite',
            destination: 'Stats/Index',
            origine: null,
            duree_ms: SEUIL_EN_MS + 1660,
            attente_du_worker_ms: 40,
            connexion_ms: 40,
            reponse_du_serveur_ms: 61,
            temps_du_serveur_ms: 55,
            avant_affichage_ms: 2490,
            peinture_ms: 0,
            fichiers: 2,
            fichiers_ms: 2200,
            premier_passage: true,
            seance_en_cours: false,
            worker_controle: true,
            installee: false,
            reseau: null,
        })
    })

    it('ne rapporte pas une visite sous le seuil', async () => {
        const { routeur, envoyer } = monter()

        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('mesure la peinture : du navigate à la dernière image', async () => {
        const { routeur, envoyer, avancer, etat } = monter()

        etat.delaiDePeinture = 90
        visiter(routeur, { avancer }, { id: 'a', duree: 1500 })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({ duree_ms: 1500 + 180, peinture_ms: 180 })
    })

    it('ne rapporte pas une durée juste sous le seuil', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: SEUIL_EN_MS - 1 })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })
})

describe('ce qui se mesure', () => {
    it.each([
        ['préchargée', { prefetch: true }],
        ['asynchrone', { async: true }],
        ['partielle (only)', { only: ['deferred'] }],
        ['partielle (reset)', { reset: ['items'] }],
    ])('ignore une visite %s', async (_nom, visite) => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: 4000, visite })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('garde la visite au premier plan quand une visite asynchrone démarre pendant elle', async () => {
        const { routeur, envoyer, avancer } = monter()

        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        routeur.emettre('before', { visit: { id: 'b', url: new URL('/x', ORIGINE), async: true } })
        avancer(3000)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
    })

    it('ne mesure pas un retour dans l’historique', async () => {
        const { routeur, envoyer, avancer } = monter()

        avancer(9000)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'history' })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('laisse les phases vides quand l’entrée de la requête manque', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: 2000 })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({
            attente_du_worker_ms: null,
            connexion_ms: null,
            reponse_du_serveur_ms: null,
            temps_du_serveur_ms: null,
            avant_affichage_ms: null,
            fichiers: 0,
            fichiers_ms: null,
        })
    })

    it('dit la page d’origine, le premier passage et la séance en cours', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', composant: 'Workouts/Index', duree: 100 })
        visiter(routeur, { avancer }, { id: 'b', composant: 'Stats/Index', duree: 100 })
        visiter(
            routeur,
            { avancer },
            {
                id: 'c',
                composant: 'Workouts/Index',
                duree: 2000,
                props: { auth: { user: { active_workout: { id: 4 } } } },
            },
        )
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
        expect(envoyer.mock.calls[0][0]).toMatchObject({
            destination: 'Workouts/Index',
            origine: 'Stats/Index',
            premier_passage: false,
            seance_en_cours: true,
        })
    })

    it('dit le type de connexion connu, et l’application installée', async () => {
        const { routeur, envoyer, avancer } = monter({
            navigator: { connection: { effectiveType: '3g' }, standalone: true },
        })

        visiter(routeur, { avancer }, { id: 'a', duree: 2000 })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({ reseau: '3g', installee: true })
    })

    it('ignore un type de connexion hors du vocabulaire, et un worker qui ne contrôle pas la page', async () => {
        const { routeur, envoyer, avancer } = monter({
            navigator: { connection: { effectiveType: 'wifi' }, serviceWorker: { controller: null } },
        })

        visiter(routeur, { avancer }, { id: 'a', duree: 2000 })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({ reseau: null, worker_controle: false })
    })
})

describe('le chargement du document', () => {
    it('rapporte une page initiale lente, sans page d’origine', async () => {
        const entree = {
            startTime: 0,
            workerStart: 30,
            requestStart: 200,
            responseStart: 260,
            responseEnd: 300,
            connectStart: 0,
            connectEnd: 0,
        }
        const { routeur, envoyer, avancer } = monter({ entreesDeNavigation: [entree] })

        avancer(3200)
        routeur.emettre('navigate', { page: { component: 'Dashboard', props: {} }, type: 'initial', visitId: 'i' })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
        expect(envoyer.mock.calls[0][0]).toMatchObject({
            type: 'document',
            destination: 'Dashboard',
            origine: null,
            duree_ms: 3200,
            attente_du_worker_ms: 30,
            reponse_du_serveur_ms: 60,
            avant_affichage_ms: 2900,
            premier_passage: true,
        })
    })

    it('ne rapporte pas une page initiale ouverte pendant que l’onglet était masqué', async () => {
        const { routeur, envoyer, avancer } = monter({ document: { hidden: true } })

        avancer(9000)
        routeur.emettre('navigate', { page: { component: 'Dashboard', props: {} }, type: 'initial', visitId: 'i' })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })
})

describe('les limites', () => {
    it('ne rapporte une page qu’une fois par document', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: 3000 })
        visiter(routeur, { avancer }, { id: 'b', duree: 4000 })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
    })

    it('rapporte deux pages lentes, chacune une fois', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', composant: 'Stats/Index', duree: 3000 })
        visiter(routeur, { avancer }, { id: 'b', composant: 'Workouts/Index', duree: 3000 })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(2)
    })

    it(`n’en rapporte pas plus de ${LIMITE_PAR_PAGE} par document`, async () => {
        const { routeur, envoyer, avancer } = monter()

        for (let rang = 0; rang < LIMITE_PAR_PAGE + 5; rang++) {
            visiter(routeur, { avancer }, { id: `v${rang}`, composant: `Pages/P${rang}`, duree: 2000 })
        }

        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(LIMITE_PAR_PAGE)
    })

    it('ne rapporte pas une navigation pendant laquelle l’onglet a quitté l’écran', async () => {
        const { routeur, envoyer, avancer, masquer, fenetre } = monter()

        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        avancer(1000)
        masquer()
        fenetre.document.hidden = false
        avancer(5000)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('ne part pas hors ligne', async () => {
        const { routeur, envoyer, avancer } = monter({ navigator: { onLine: false } })

        visiter(routeur, { avancer }, { id: 'a', duree: 4000 })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('ne part pas en économie de données', async () => {
        const { routeur, envoyer, avancer } = monter({ navigator: { connection: { saveData: true } } })

        visiter(routeur, { avancer }, { id: 'a', duree: 4000 })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })
})

describe('ce qui part', () => {
    it('ne porte ni adresse, ni identifiant, ni texte libre', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(
            routeur,
            { avancer },
            { id: 'a', adresse: '/workouts/1234?semaine=3#haut', composant: 'Workouts/Show', duree: 3000 },
        )
        await laisserPartir()

        const charge = JSON.stringify(envoyer.mock.calls[0][0])

        expect(charge).not.toContain('1234')
        expect(charge).not.toContain('semaine')
        expect(charge).not.toContain('http')
        expect(Object.keys(envoyer.mock.calls[0][0]).sort()).toEqual(
            [
                'attente_du_worker_ms',
                'avant_affichage_ms',
                'peinture_ms',
                'connexion_ms',
                'reseau',
                'destination',
                'duree_ms',
                'fichiers',
                'fichiers_ms',
                'installee',
                'origine',
                'premier_passage',
                'reponse_du_serveur_ms',
                'seance_en_cours',
                'temps_du_serveur_ms',
                'type',
                'worker_controle',
            ].sort(),
        )
    })

    it('se tait quand l’envoi échoue', async () => {
        const { routeur, envoyer, avancer } = monter()

        envoyer.mockRejectedValue(new Error('hors réseau'))
        visiter(routeur, { avancer }, { id: 'a', duree: 3000 })

        await expect(laisserPartir()).resolves.toBeUndefined()
        expect(envoyer).toHaveBeenCalledTimes(1)
    })

    it('envoie par fetch vers la route de collecte, avec le jeton CSRF, en keepalive', async () => {
        const fetchSimule = vi.fn().mockResolvedValue({ ok: true })

        vi.stubGlobal('fetch', fetchSimule)
        await envoyerParFetch({ type: 'visite' })

        expect(fetchSimule).toHaveBeenCalledWith('/navigations-lentes.store', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-CSRF-TOKEN': 'jeton',
            },
            body: JSON.stringify({ type: 'visite' }),
            keepalive: true,
        })

        vi.unstubAllGlobals()
    })
})

describe('l’installation', () => {
    it('retire ses écouteurs à la désinstallation', async () => {
        const { routeur, rapporteur, ecouteursDuDocument } = monter()

        expect(routeur.nombreDEcouteurs()).toBeGreaterThan(0)
        expect(ecouteursDuDocument.size).toBe(1)

        rapporteur.desinstaller()

        expect(routeur.nombreDEcouteurs()).toBe(0)
        expect(ecouteursDuDocument.size).toBe(0)
    })

    it('ne s’installe pas sans API de performance', () => {
        expect(
            installerLeRapporteurDeNavigationsLentes({ routeur: routeurSimule(), fenetre: { performance: {} } }),
        ).toBeNull()
    })
})

describe('les cas limites de la mesure', () => {
    it('envoie sans jeton CSRF quand la page n’en porte pas', async () => {
        const fetchSimule = vi.fn().mockResolvedValue({ ok: true })

        document.head.innerHTML = ''
        vi.stubGlobal('fetch', fetchSimule)
        await envoyerParFetch({ type: 'visite' })

        expect(fetchSimule.mock.calls[0][1].headers['X-CSRF-TOKEN']).toBe('')

        vi.unstubAllGlobals()
    })

    it('rapporte une visite dont l’adresse ne se lit pas, sans entrée de requête', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: 3000, visite: {} })
        await laisserPartir()
        envoyer.mockClear()

        routeur.emettre('before', { visit: { id: 'b', url: 'http://[adresse' } })
        avancer(3000)
        routeur.emettre('navigate', { page: { component: 'Autre/Page', props: {} }, type: 'visit', visitId: 'b' })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
        expect(envoyer.mock.calls[0][0]).toMatchObject({ attente_du_worker_ms: null, reponse_du_serveur_ms: null })
    })

    it('laisse vides les phases qu’une entrée de requête ne renseigne pas, et ignore un fichier sans adresse lisible', async () => {
        const { routeur, envoyer, avancer, etat } = monter()

        avancer(5000)
        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        etat.ressources = [
            {
                name: `${ORIGINE}/stats`,
                initiatorType: 'xmlhttprequest',
                startTime: 5000,
                workerStart: 0,
                connectStart: 0,
                connectEnd: 0,
                requestStart: 0,
                responseStart: 0,
                responseEnd: 0,
                serverTiming: [],
            },
            { name: 'pas une adresse', initiatorType: 'script', startTime: 5100, responseEnd: 5200 },
        ]
        avancer(3000)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({
            attente_du_worker_ms: null,
            connexion_ms: null,
            reponse_du_serveur_ms: null,
            avant_affichage_ms: null,
            fichiers: 0,
            fichiers_ms: null,
        })
    })

    it('laisse la visibilité sans effet quand la page n’est pas masquée', async () => {
        const { routeur, envoyer, avancer, ecouteursDuDocument } = monter()

        ecouteursDuDocument.get('visibilitychange')()
        visiter(routeur, { avancer }, { id: 'a', duree: 3000 })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
    })

    it('attend la peinture par une minuterie quand la fenêtre n’a pas requestAnimationFrame', async () => {
        const { routeur, envoyer, avancer, fenetre } = monter()

        fenetre.requestAnimationFrame = undefined
        visiter(routeur, { avancer }, { id: 'a', duree: 3000 })
        await laisserPartir()

        expect(envoyer).toHaveBeenCalledTimes(1)
    })

    it('ne mesure pas une navigation sans page, et n’en fait pas la page d’origine de la suivante', async () => {
        const { routeur, envoyer, avancer } = monter()

        visiter(routeur, { avancer }, { id: 'a', duree: 3000, composant: 'Stats/Index' })
        await laisserPartir()
        envoyer.mockClear()

        routeur.emettre('navigate', { type: 'visit', visitId: 'x' })
        await laisserPartir()
        expect(envoyer).not.toHaveBeenCalled()

        visiter(routeur, { avancer }, { id: 'b', duree: 3000, composant: 'Journal/Index' })
        await laisserPartir()

        expect(envoyer.mock.calls[0][0]).toMatchObject({ origine: null })
    })

    it('oublie la visite qui finit sans avoir navigué, et laisse celle d’un autre identifiant', async () => {
        const { routeur, envoyer, avancer } = monter()

        routeur.emettre('before', { visit: { id: 'a', url: new URL('/stats', ORIGINE) } })
        routeur.emettre('finish', { visit: { id: 'autre' } })
        routeur.emettre('finish', {})
        avancer(3000)
        routeur.emettre('navigate', { page: { component: 'Stats/Index', props: {} }, type: 'visit', visitId: 'a' })
        await laisserPartir()
        expect(envoyer).toHaveBeenCalledTimes(1)
        envoyer.mockClear()

        routeur.emettre('before', { visit: { id: 'b', url: new URL('/journal', ORIGINE) } })
        routeur.emettre('finish', { visit: { id: 'b' } })
        avancer(3000)
        routeur.emettre('navigate', { page: { component: 'Journal/Index', props: {} }, type: 'visit', visitId: 'b' })
        await laisserPartir()

        expect(envoyer).not.toHaveBeenCalled()
    })
})
