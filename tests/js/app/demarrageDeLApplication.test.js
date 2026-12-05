import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const jsRoot = resolve(__dirname, '../../../resources/js')

/**
 * Le point d'entrée de l'application : ce qu'il installe, dans quel ordre, et
 * si le montage attend la coquille hors ligne. Tout ce qu'il appelle est
 * remplacé par un espion ; seul l'enchaînement est celui de `main.js`.
 */
const appels = vi.hoisted(() => ({ journal: [], inertia: null, coquille: false, demarrage: null }))
const noter = (nom) => () => {
    appels.journal.push(nom)
}

vi.mock('virtual:pwa-register', () => ({ registerSW: 'registerSW' }))
vi.mock('@/Utils/couleurs', () => ({ jeton: (nom) => `jeton:${nom}` }))
vi.mock('@inertiajs/vue3', () => ({
    router: { routeur: true },
    http: { http: true },
    createInertiaApp: (options) => {
        appels.journal.push('createInertiaApp')
        appels.inertia = options
    },
}))
vi.mock('laravel-vite-plugin/inertia-helpers', () => ({
    resolvePageComponent: vi.fn((chemin, pages) => ({ chemin, pages })),
}))
vi.mock('ziggy-js', () => ({ ZiggyVue: { install: vi.fn() } }))
vi.mock('@/Utils/rapporteurDErreurs', () => ({ installerLeRapporteurDErreurs: vi.fn(noter('rapporteurDErreurs')) }))
vi.mock('@/Utils/historiqueDuCompte', () => ({ installerLaGardeDeLHistorique: vi.fn(noter('gardeDeLHistorique')) }))
vi.mock('@/Utils/miseAJourDuWorker', () => ({ inscrireLeWorker: vi.fn(noter('worker')) }))
vi.mock('@/Utils/routeGlobale', () => ({ installerLaRouteGlobale: vi.fn(noter('routeGlobale')) }))
vi.mock('@/Utils/visitesHorsLigne', () => ({ installerLesVisitesHorsLigne: vi.fn(noter('visitesHorsLigne')) }))
vi.mock('@/Utils/sondeDuServeur', () => ({ installerLaSondeDuServeur: vi.fn(noter('sonde')) }))
vi.mock('@/Utils/ecritureDesCopies', () => ({
    installerLEcritureDesCopies: vi.fn(() => {
        appels.journal.push('ecritureDesCopies')
        return 'ecriture'
    }),
}))
vi.mock('@/Utils/prechauffage', () => ({ installerLePrechauffage: vi.fn(noter('prechauffage')) }))
vi.mock('@/Utils/prechargementDesPages', () => ({ precharger: vi.fn(noter('precharger')) }))
vi.mock('@/Utils/copiesHorsLigne', () => ({ oublierLesCopiesDUnAutreTitulaire: 'oublier' }))
vi.mock('@/Utils/messagesDuWorker', () => ({ installerLesMessagesDuWorker: vi.fn(noter('messagesDuWorker')) }))
vi.mock('@/Utils/demarrageHorsLigne', () => ({
    estLaCoquille: () => appels.coquille,
    demarrerHorsLigne: () => appels.demarrage,
}))
vi.mock('@/composables/useInvitationDInstallation', () => ({
    installerLInvitationDInstallation: vi.fn(noter('invitation')),
}))
vi.mock('@/Utils/policeDeRepliDesIcones', () => ({ installerLaPoliceDeRepliDesIcones: vi.fn(noter('police')) }))
vi.mock('@/Utils/releveDesTemps', () => ({ installerLeReleveDesTemps: vi.fn(noter('releveDesTemps')) }))
vi.mock('@/Utils/rapporteurDeNavigationsLentes', () => ({
    installerLeRapporteurDeNavigationsLentes: vi.fn(noter('navigationsLentes')),
}))

const charger = async ({ coquille = false, demarrage = null } = {}) => {
    vi.resetModules()
    appels.journal = []
    appels.inertia = null
    appels.coquille = coquille
    appels.demarrage = demarrage
    await import('../../../resources/js/main.js')
    await Promise.resolve()
    await Promise.resolve()
}

beforeEach(() => {
    delete window.Inertia
    vi.unstubAllEnvs()
})

describe('main.js', () => {
    it('pose d’emblée la police, les messages du worker et l’invitation, avant tout le reste', async () => {
        await charger()

        expect(appels.journal.slice(0, 3)).toEqual(['police', 'messagesDuWorker', 'invitation'])
    })

    it('installe le worker, les gardes et les relevés avant createInertiaApp, puis précharge les pages', async () => {
        await charger()

        expect(appels.journal.slice(3)).toEqual([
            'worker',
            'gardeDeLHistorique',
            'visitesHorsLigne',
            'sonde',
            'ecritureDesCopies',
            'prechauffage',
            'releveDesTemps',
            'navigationsLentes',
            'routeGlobale',
            'createInertiaApp',
            'precharger',
        ])
        expect(window.Inertia).toEqual({ routeur: true })
    })

    it('titre les pages avec le nom de l’application et résout leur composant dans Pages/', async () => {
        await charger()
        const { resolvePageComponent } = await import('laravel-vite-plugin/inertia-helpers')

        expect(appels.inertia.title('Séance')).toMatch(/^Séance - .+/)
        expect(appels.inertia.progress.color).toBe('jeton:text-muted')
        expect(appels.inertia.resolve('Dashboard').chemin).toBe('./Pages/Dashboard.vue')
        expect(resolvePageComponent).toHaveBeenCalledOnce()
    })

    it('ne connaît que les pages du dossier Pages, chacune chargeable à la demande', async () => {
        await charger()
        const { pages } = appels.inertia.resolve('Dashboard')
        const surLeDisque = readdirSync(resolve(jsRoot, 'Pages'), { recursive: true }).filter((f) => f.endsWith('.vue'))

        expect(Object.keys(pages).sort()).toEqual(surLeDisque.map((f) => `./Pages/${f}`).sort())
        const modules = await Promise.all(Object.values(pages).map((charge) => charge()))
        modules.forEach((module) => expect(module.default).toBeTruthy())
    }, 60000)

    it('titre les pages avec VITE_APP_NAME quand il est défini', async () => {
        vi.stubEnv('VITE_APP_NAME', 'Salle')
        await charger()

        expect(appels.inertia.title('Séance')).toBe('Séance - Salle')
    })

    it('monte l’application avec le plugin d’Inertia, Ziggy, le rapporteur d’erreurs et la directive press', async () => {
        await charger()
        const { installerLeRapporteurDErreurs } = await import('@/Utils/rapporteurDErreurs')
        const { ZiggyVue } = await import('ziggy-js')
        const el = document.createElement('div')
        const plugin = { install: vi.fn() }

        const monte = appels.inertia.setup({ el, App: { render: () => null }, props: {}, plugin })

        expect(monte).toBeTruthy()
        expect(plugin.install).toHaveBeenCalledOnce()
        expect(ZiggyVue.install).toHaveBeenCalledOnce()
        expect(installerLeRapporteurDErreurs).toHaveBeenCalledOnce()
    })

    it('charge le code d’une page de la barre du bas depuis le dossier Pages', async () => {
        await charger()
        const { precharger } = await import('@/Utils/prechargementDesPages')

        const module = await precharger.mock.calls[0][0].charger('Achievements/Index')

        expect(module.default).toBeTruthy()
    })

    it('transmet au worker le routeur et le client http, et au préchauffage le routeur et l’écriture', async () => {
        await charger()
        const { inscrireLeWorker } = await import('@/Utils/miseAJourDuWorker')
        const { installerLePrechauffage } = await import('@/Utils/prechauffage')

        expect(inscrireLeWorker).toHaveBeenCalledWith({
            registerSW: 'registerSW',
            routeur: { routeur: true },
            http: { http: true },
        })
        expect(installerLePrechauffage).toHaveBeenCalledWith({ routeur: { routeur: true }, ecriture: 'ecriture' })
    })

    describe('dans la coquille hors ligne', () => {
        it('ne démarre rien avant la fin du démarrage hors ligne, puis monte si une page est montée', async () => {
            let finir
            await charger({
                coquille: true,
                demarrage: new Promise((resolve) => {
                    finir = resolve
                }),
            })
            expect(appels.journal).toEqual(['police', 'messagesDuWorker', 'invitation'])

            finir({ montee: true })
            await Promise.resolve()
            await Promise.resolve()

            expect(appels.journal).toContain('createInertiaApp')
        })

        it('laisse la coquille statique quand aucune page n’est montée', async () => {
            await charger({ coquille: true, demarrage: Promise.resolve({ montee: false }) })

            expect(appels.journal).toEqual(['police', 'messagesDuWorker', 'invitation'])
        })
    })
})
