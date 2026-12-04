import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import {
    ATTENTE_DES_ENTREES_EN_MS,
    installerLeRapporteurDeNavigationsLentes,
} from '@/Utils/rapporteurDeNavigationsLentes'
import { RequeteSimulee, reponseInertia, requetes, reseau } from './reseauSimule'

/*
 * Le rapporteur des navigations lentes avec le vrai client d'Inertia 3 : ce
 * que ses évènements disent vraiment d'une visite (`before`, `navigate` et son
 * `type`, la page initiale comprise). Seule une visite au premier plan, ni
 * préchargée, ni asynchrone, ni partielle, est mesurée ; la page est le nom de
 * son composant, jamais son adresse.
 *
 * L'horloge et les entrées de performance se fabriquent : jsdom n'en a pas.
 */

const ORIGINE = window.location.origin

let instant = 0
const envoyer = vi.fn().mockResolvedValue({ ok: true })

const fenetreSimulee = () => ({
    location: window.location,
    document,
    navigator: { onLine: true, serviceWorker: { controller: {} } },
    matchMedia: () => ({ matches: false }),
    performance: {
        now: () => instant,
        getEntriesByType: () => [],
        getEntriesByName: () => [],
    },
    requestAnimationFrame: (rappel) => setTimeout(rappel, 0),
    setTimeout,
})

const page = (composant, url, extra = {}) => ({
    component: composant,
    url,
    version: 'version-de-la-page',
    props: { errors: {}, titre: composant },
    ...extra,
})

const Page = {
    props: ['titre'],
    render() {
        return h('p', { id: 'titre' }, this.titre)
    },
}

let routeur
let installe
let rapportsInitiaux = []

beforeAll(async () => {
    vi.stubGlobal('XMLHttpRequest', RequeteSimulee)
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    document.body.innerHTML = '<div id="app"></div>'
    window.history.replaceState(null, '', '/dashboard')

    const inertia = await import('@inertiajs/vue3')
    routeur = inertia.router
    installe = installerLeRapporteurDeNavigationsLentes({ routeur, fenetre: fenetreSimulee(), envoyer })

    instant = 3000
    await inertia.createInertiaApp({
        page: page('Dashboard', '/dashboard'),
        resolve: () => Page,
        setup: ({ el, App, props, plugin }) =>
            createApp({ render: () => h(App, props) })
                .use(plugin)
                .mount(el),
    })

    await toutLaisserPartir()
    rapportsInitiaux = envoyer.mock.calls.map(([charge]) => charge)
})

beforeEach(async () => {
    reseau.mode = 'repond'
    reseau.prochains = []
    reseau.reponse = reponseInertia(page('Dashboard', '/dashboard'))
    instant = 0

    let remise = false
    routeur.replace({ ...page('Dashboard', '/dashboard'), onFinish: () => (remise = true) })
    await vi.waitUntil(() => remise)

    routeur.flushAll()
    requetes.length = 0
    envoyer.mockClear()
})

afterAll(() => {
    installe?.desinstaller()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const visiter = async (adresse, options = {}) => {
    let finie = false

    routeur.visit(adresse, { ...options, onFinish: () => (finie = true) })
    await vi.waitUntil(() => finie)
}

/** Laisse passer deux images et l’attente avant l’envoi. */
const toutLaisserPartir = () => new Promise((resoudre) => setTimeout(resoudre, ATTENTE_DES_ENTREES_EN_MS + 50))

/**
 * Rend la page « peinte » `duree` plus tard que son `before` : l'écouteur,
 * posé après celui du rapporteur, avance l'horloge à la page.
 */
const avecUneDuree = async (duree, action) => {
    const retirer = routeur.on('navigate', () => {
        instant += duree
    })

    try {
        await action()
        await toutLaisserPartir()
    } finally {
        retirer()
    }
}

describe('les navigations lentes, avec le vrai client', () => {
    it('a rapporté la page initiale, lente, sans page d’origine', () => {
        // Le `navigate` initial, que `beforeAll` a laissé venir à 3 000 ms de l'ouverture du document.
        expect(rapportsInitiaux).toHaveLength(1)
        expect(rapportsInitiaux[0]).toMatchObject({
            type: 'document',
            destination: 'Dashboard',
            origine: null,
            duree_ms: 3000,
            premier_passage: true,
        })
    })

    it('rapporte une visite lente par le nom de son composant et celui de la page d’origine, jamais par l’adresse', async () => {
        reseau.reponse = reponseInertia(page('Stats', '/stats/12?periode=mois'))

        await avecUneDuree(2500, () => visiter('/stats/12?periode=mois'))

        expect(envoyer).toHaveBeenCalledTimes(1)
        expect(envoyer.mock.calls[0][0]).toMatchObject({
            type: 'visite',
            destination: 'Stats',
            origine: 'Dashboard',
            duree_ms: 2500,
            premier_passage: true,
        })
        expect(JSON.stringify(envoyer.mock.calls[0][0])).not.toMatch(/12|periode|\/stats/)
        expect(requetes.map((requete) => requete.url)).toEqual([`${ORIGINE}/stats/12?periode=mois`])
    })

    it('ne rapporte pas une visite rapide', async () => {
        reseau.reponse = reponseInertia(page('Workouts', '/workouts'))

        await avecUneDuree(200, () => visiter('/workouts'))

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('ne rapporte ni un préchargement, ni une visite asynchrone, ni un rechargement partiel', async () => {
        reseau.reponse = reponseInertia(page('Habits', '/habits'))

        await avecUneDuree(3000, async () => {
            let prechargee = false
            routeur.prefetch('/habits', { onPrefetched: () => (prechargee = true) }, { cacheFor: 1000 })
            await vi.waitUntil(() => prechargee)

            reseau.reponse = reponseInertia(page('Dashboard', '/dashboard'))
            let rechargee = false
            routeur.reload({ only: ['titre'], onFinish: () => (rechargee = true) })
            await vi.waitUntil(() => rechargee)

            reseau.reponse = reponseInertia(page('Goals', '/goals'))
            await visiter('/goals', { async: true })
        })

        expect(envoyer).not.toHaveBeenCalled()
    })

    it('ne rapporte une page qu’une fois par document', async () => {
        reseau.reponse = reponseInertia(page('Journal', '/journal'))
        await avecUneDuree(2500, () => visiter('/journal'))

        reseau.reponse = reponseInertia(page('Journal', '/journal?mois=11'))
        await avecUneDuree(2500, () => visiter('/journal?mois=11'))

        expect(envoyer).toHaveBeenCalledTimes(1)
    })
})
