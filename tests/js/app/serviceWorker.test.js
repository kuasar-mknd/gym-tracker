import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ADRESSE_DE_LA_SONDE } from '@/Utils/sondeDuServeur'
import { EN_TETES_DE_LA_COQUILLE } from '@/sw/coquilleServie'
import { MESSAGE_ATTENDRE_LA_REPONSE } from '@/sw/navigationsHorsLigne'
import { jsRoot } from '../conventions/sourceFiles'

const clientsClaim = vi.fn()
const cleanupOutdatedCaches = vi.fn()
const precacheAndRoute = vi.fn()
/** La page « hors ligne » telle que le precache la rend : sans aucun en-tête de sécurité. */
const PAGE_HORS_LIGNE = '<!DOCTYPE html><html lang="fr"><body>Pas de réseau</body></html>'
const matchPrecache = vi.fn(
    async () => new Response(PAGE_HORS_LIGNE, { headers: { 'Content-Type': 'text/html', ETag: '"precache"' } }),
)
/** La clé du precache d'une adresse : aucune, sauf pour les adresses que le cas y met. */
const getCacheKeyForURL = vi.fn(() => undefined)
const NOM_DU_PRECACHE = 'workbox-precache-v2-http://localhost/'

vi.mock('workbox-core', () => ({
    clientsClaim: (...args) => clientsClaim(...args),
    cacheNames: { precache: NOM_DU_PRECACHE },
}))
vi.mock('workbox-precaching', () => ({
    cleanupOutdatedCaches: (...args) => cleanupOutdatedCaches(...args),
    getCacheKeyForURL: (...args) => getCacheKeyForURL(...args),
    matchPrecache: (...args) => matchPrecache(...args),
    precacheAndRoute: (...args) => precacheAndRoute(...args),
}))

/**
 * La construction précédente se teste dans constructionPrecedente.test.js,
 * et sur deux constructions dans deuxConstructions.test.js ; ici, seulement le
 * branchement : l'installation, l'activation, et la promesse remise à
 * `waitUntil`.
 */
const constructionMiseDeCote = Promise.resolve('construction mise de côté')
const constructionBasculee = Promise.resolve('construction basculée')
const mettreDeCoteLaConstructionPrecedente = vi.fn(() => constructionMiseDeCote)
const basculerLaConstructionPrecedente = vi.fn(() => constructionBasculee)

vi.mock('@/sw/constructionPrecedente', () => ({
    mettreDeCoteLaConstructionPrecedente: (...args) => mettreDeCoteLaConstructionPrecedente(...args),
    basculerLaConstructionPrecedente: (...args) => basculerLaConstructionPrecedente(...args),
}))

/**
 * Le renouvellement lui-même se teste dans renouvellementDAbonnement.test.js ;
 * ici, seulement le branchement : le bon évènement, le bon gestionnaire de push,
 * et la promesse remise à `waitUntil`.
 */
const abonnementRenouvele = Promise.resolve('abonnement renouvelé')
const renouvelerLAbonnement = vi.fn(() => abonnementRenouvele)

vi.mock('@/sw/renouvellementDAbonnement', () => ({
    renouvelerLAbonnement: (...args) => renouvelerLAbonnement(...args),
}))

/**
 * The worker is a module of side effects: importing it *is* running it. So the
 * globals a worker scope would provide are put in place first, the two
 * `addEventListener` calls are captured off the spy, and the handlers are then
 * driven directly — there is no worker environment here to dispatch to them.
 *
 * What is worth pinning down: the two calls at the top, which are the whole fix
 * for a PWA that kept serving a stale build after every deploy, and the push
 * handler's permission gate, which is the difference between a silent no-op and
 * a thrown error inside `event.waitUntil`.
 *
 * Both handlers also hand their work to `event.waitUntil`, which is what keeps
 * the worker alive until that work finishes — without it the browser is free to
 * kill the process mid-notification. The two spies below return distinct
 * sentinels so the tests can assert *which* promise was handed over, rather than
 * merely that something was.
 */
const notificationShown = Promise.resolve('notification shown')
const windowOpened = Promise.resolve('window opened')

const showNotification = vi.fn(() => notificationShown)
const openWindow = vi.fn(() => windowOpened)
const skipWaiting = vi.fn()
const listeners = {}

/**
 * Les fenetres que le worker trouvera au moment du clic. Un tableau vide est le
 * cas « application fermee » ; le test le remplit pour le cas « deja ouverte ».
 */
const fenetresOuvertes = []
const matchAll = vi.fn(() => Promise.resolve(fenetresOuvertes))

/**
 * Une fenetre cliente, telle que `clients.matchAll` en rend.
 *
 * `navigate` n'est offert qu'aux fenetres que ce worker controle : l'omettre
 * reproduit une fenetre qu'il ne controle pas encore.
 *
 * @param {{navigate?: false|(() => Promise<unknown>)}} options
 */
const fenetreCliente = ({ navigate } = {}) => ({
    focus: vi.fn(() => Promise.resolve('fenetre reprise')),
    ...(navigate === false ? {} : { navigate: vi.fn(navigate ?? (() => Promise.resolve())) }),
})

const manifest = [{ url: '/assets/app.js', revision: 'abc' }]

const originalClients = globalThis.clients

/*
 * Les globales du worker sont posées AVANT toute importation, pas dans un
 * `beforeAll` : Vitest 5 évalue le module de test — et donc son graphe — avant
 * de lancer les crochets, si bien que `sw.js` tournait sur un `self` encore nu
 * et ses quatre appels de tête ne touchaient plus les espions.
 */
vi.spyOn(self, 'addEventListener').mockImplementation((type, handler) => {
    listeners[type] = handler
})

self.skipWaiting = skipWaiting
self.__WB_MANIFEST = manifest
const pushManager = { getSubscription: vi.fn(), subscribe: vi.fn() }
const navigationPreload = { enable: vi.fn(async () => undefined) }
self.registration = { showNotification, pushManager, navigationPreload }
globalThis.clients = { openWindow, matchAll }

/*
 * `self.Notification` n'est deliberement pas pose.
 *
 * C'est l'interface globale de notification dans la PORTEE DU WORKER, qui n'est
 * pas celle de la page, et rien ne garantit qu'un navigateur l'y expose. Le
 * gestionnaire s'appuyait dessus pour decider s'il devait afficher quoi que ce
 * soit ; le test, lui, la posait — donc le seul cas qui comptait, celui ou elle
 * est absente, n'etait jamais joue, et la suite restait verte sur un worker qui
 * n'affichait rien.
 */
delete self.Notification

/**
 * Ce que le module a fait en s'important, relevé tout de suite.
 *
 * Vitest 5 vide l'historique des espions avant chaque test : le relever dans le
 * test, c'est le relever après l'effacement, et l'assertion échoue sur un
 * module qui a pourtant bien tourné.
 */
const auDemarrage = {}

beforeAll(async () => {
    await import('@/sw.js')

    auDemarrage.skipWaiting = skipWaiting.mock.calls.length
    auDemarrage.clientsClaim = clientsClaim.mock.calls.length
    auDemarrage.cleanupOutdatedCaches = cleanupOutdatedCaches.mock.calls.length
    auDemarrage.precache = precacheAndRoute.mock.calls[0]
})

afterAll(() => {
    globalThis.clients = originalClients
    vi.restoreAllMocks()
})

beforeEach(() => {
    showNotification.mockClear()
    openWindow.mockClear()
    matchAll.mockClear()
    fenetresOuvertes.length = 0
})

/**
 * Drives the push handler the way the browser would.
 *
 * @param {Object|undefined} payload - The JSON body, or undefined for a bare push.
 * @returns {{shown: Array, waited: Array}} The arguments handed to
 *   showNotification, and whatever the handler asked the browser to wait on.
 */
const pushed = (payload) => {
    const waited = []
    listeners.push({
        data: payload === undefined ? undefined : { json: () => payload },
        waitUntil: (promise) => waited.push(promise),
    })

    return { shown: showNotification.mock.calls[0], waited }
}

describe('mise en service du worker', () => {
    it('prend la main immédiatement au lieu d’attendre la fermeture des onglets', () => {
        // Without these two the new worker sits in "waiting" forever: an
        // installed PWA is suspended, never closed, so it kept serving the build
        // it was installed with.
        expect(auDemarrage.skipWaiting).toBeGreaterThan(0)
        expect(auDemarrage.clientsClaim).toBeGreaterThan(0)
    })

    it('jette les précaches des versions précédentes', () => {
        expect(auDemarrage.cleanupOutdatedCaches).toBeGreaterThan(0)
    })

    it('précache le manifeste que le build lui injecte', () => {
        // Precaching a literal list instead would freeze the worker on whatever
        // asset names existed the day it was written.
        expect(auDemarrage.precache[0]).toEqual(manifest)
    })

    /*
     * La route du precache ne répond qu'à l'adresse exacte de ses fichiers :
     * l'écouteur du worker le sait par `getCacheKeyForURL`, qui ne lit
     * qu'elle (#2048, partie F).
     */
    it('ne laisse la route du precache répondre qu’à l’adresse exacte de ses fichiers', () => {
        expect(auDemarrage.precache).toEqual([
            manifest,
            { cleanURLs: false, directoryIndex: null, ignoreURLParametersMatching: [] },
        ])
    })

    /*
     * Workbox refuse un worker où son point d'injection apparaît deux fois :
     * le precache et la construction précédente lisent le même manifeste.
     */
    it('ne lit qu’une fois le manifeste injecté', () => {
        const source = readFileSync(join(jsRoot, 'sw.js'), 'utf8')

        expect(source.match(/self\.__WB_MANIFEST/g)).toHaveLength(1)
    })
})

describe('un déploiement pendant qu’une page est ouverte', () => {
    const magasinDuWorker = { magasin: 'du worker' }

    beforeEach(() => {
        vi.stubGlobal('caches', magasinDuWorker)
        mettreDeCoteLaConstructionPrecedente.mockClear()
        basculerLaConstructionPrecedente.mockClear()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('met de côté, à l’installation, ce que le nouveau manifeste n’a plus', () => {
        const attendu = []
        listeners.install({ waitUntil: (promesse) => attendu.push(promesse) })

        expect(mettreDeCoteLaConstructionPrecedente).toHaveBeenCalledExactlyOnceWith({
            magasin: magasinDuWorker,
            nomDuPrecache: NOM_DU_PRECACHE,
            manifeste: manifest,
            origine: self.location.origin,
        })
        expect(attendu).toEqual([constructionMiseDeCote])
    })

    it('range à l’activation ce que l’installation a mis de côté, en plus du préchargement', async () => {
        const attendu = []
        listeners.activate({ waitUntil: (promesse) => attendu.push(promesse) })
        await Promise.all(attendu)

        expect(basculerLaConstructionPrecedente).toHaveBeenCalledExactlyOnceWith(magasinDuWorker)
        expect(attendu).toContain(constructionBasculee)
        expect(attendu).toHaveLength(2)
    })
})

describe('réception d’une notification push', () => {
    it('affiche même là où le worker n’expose pas Notification', () => {
        // Le cas iOS, et la raison d’être du correctif. Le gestionnaire sortait
        // sur `!(self.Notification && …)` : là où l’interface n’est pas exposée
        // dans la portée du worker, la garde était fausse à CHAQUE push et rien
        // ne s’affichait jamais. Elle ne protégeait de rien — la spécification
        // interdit de délivrer un push à un abonnement dont la permission a été
        // retirée — et elle coûtait tout, puisqu’un worker qui reçoit sans rien
        // montrer se fait révoquer son abonnement.
        expect(self.Notification).toBeUndefined()

        expect(pushed({ title: 'Séance' }).shown[0]).toBe('Séance')
    })

    it('retient le worker en vie jusqu’à ce que la notification soit affichée', () => {
        // Showing the notification without handing the promise to waitUntil
        // leaves the browser free to kill the worker mid-flight, and the push
        // then lands sometimes — which is the worst of the three outcomes.
        expect(pushed({ title: 'Séance' }).waited).toEqual([notificationShown])
    })

    it('reprend chaque champ du message à sa place', () => {
        const {
            shown: [title, options],
        } = pushed({
            title: 'Repos terminé',
            body: 'Série suivante',
            icon: '/timer.svg',
            data: { url: '/workouts/12' },
            actions: [{ action: 'open', title: 'Ouvrir' }],
        })

        // Field by field: a handler that put the body in the title, or the icon
        // in the badge, still shows a notification carrying all the same strings.
        expect(title).toBe('Repos terminé')
        expect(options).toEqual({
            body: 'Série suivante',
            icon: '/timer.svg',
            badge: '/badge-96x96.png',
            data: { url: '/workouts/12' },
            actions: [{ action: 'open', title: 'Ouvrir' }],
        })
    })

    it('comble un message incomplet plutôt que d’afficher des trous', () => {
        const {
            shown: [title, options],
        } = pushed({})

        expect(title).toBe('Gym Tracker')
        expect(options).toEqual({
            body: 'Nouvelle notification !',
            icon: '/pwa-192x192.png',
            badge: '/badge-96x96.png',
            data: { url: '/' },
            actions: [],
        })
    })

    it('survit à un push sans charge utile', () => {
        // A push with no body at all is legal, and `event.data.json()` on it
        // throws — inside a handler that is a rejected waitUntil and no
        // notification, for a message the server did send.
        const {
            shown: [title, options],
        } = pushed(undefined)

        expect(title).toBe('Gym Tracker')
        expect(options.data).toEqual({ url: '/' })
    })

    it('survit à une charge utile que json() refuse de lire', () => {
        // Troisième chemin muet : `json()` lève sur un corps qui n’est pas du
        // JSON, l’exception traversait `waitUntil`, et le navigateur comptait
        // une notification promise puis jamais montrée.
        const waited = []
        listeners.push({
            data: {
                json: () => {
                    throw new SyntaxError('Unexpected token')
                },
            },
            waitUntil: (promise) => waited.push(promise),
        })

        expect(showNotification).toHaveBeenCalledWith('Gym Tracker', expect.objectContaining({ data: { url: '/' } }))
        expect(waited).toEqual([notificationShown])
    })
})

describe('clic sur une notification', () => {
    /**
     * Drives the notificationclick handler the way the browser would.
     *
     * @param {{data?: object, action?: string}} evenement - Ce que la
     *   notification transporte, et le bouton touché s’il y en a un.
     * @returns {{close: Function, waited: Array}} The close spy, and whatever
     *   the handler asked the browser to wait on.
     */
    const clicked = ({ data, action } = {}) => {
        const close = vi.fn()
        const waited = []

        listeners.notificationclick({
            action,
            notification: { close, data },
            waitUntil: (promise) => waited.push(promise),
        })

        return { close, waited }
    }

    it('ferme la notification et ouvre la page qu’elle transportait', async () => {
        const { close, waited } = clicked({ data: { url: '/workouts/12' } })
        await Promise.all(waited)

        // Opening a fixed '/' would drop the user on the dashboard for a
        // notification that was about one specific session. La destination se
        // lisait dans un champ `action_url` que le serveur n’a jamais envoyé.
        expect(close).toHaveBeenCalled()
        expect(openWindow).toHaveBeenCalledWith('/workouts/12')
    })

    it('retient le worker en vie jusqu’à ce que la page soit ouverte', async () => {
        // openWindow is asynchronous: a worker shut down before it resolves
        // closes the notification and opens nothing.
        const { waited } = clicked({ data: { url: '/workouts/12' } })

        expect(waited).toHaveLength(1)
        await expect(waited[0]).resolves.toBe('window opened')
    })

    it('reprend la fenêtre déjà ouverte au lieu d’en empiler une seconde', async () => {
        const fenetre = fenetreCliente()
        fenetresOuvertes.push(fenetre)

        const { waited } = clicked({ data: { url: '/stats' } })
        await Promise.all(waited)

        // En installé, `openWindow` pose un second exemplaire de l’application
        // par-dessus celui que l’utilisateur avait déjà.
        expect(openWindow).not.toHaveBeenCalled()
        expect(fenetre.navigate).toHaveBeenCalledWith('/stats')
        expect(fenetre.focus).toHaveBeenCalled()
    })

    it('met la fenêtre au premier plan même quand elle refuse de naviguer', async () => {
        const fenetre = fenetreCliente({ navigate: () => Promise.reject(new Error('non contrôlée')) })
        fenetresOuvertes.push(fenetre)

        const { waited } = clicked({ data: { url: '/stats' } })
        await Promise.all(waited)

        // `navigate()` refuse une fenêtre que le worker ne contrôle pas encore.
        // Son échec ne doit pas emporter le geste attendu, qui est de revenir à
        // l’application.
        expect(fenetre.focus).toHaveBeenCalled()
        expect(openWindow).not.toHaveBeenCalled()
    })

    it('suit le bouton touché quand la notification en portait un', async () => {
        const { waited } = clicked({ action: '/achievements', data: { url: '/' } })
        await Promise.all(waited)

        // Un bouton d’action porte sa propre destination ; iOS ne les affiche
        // pas, d’où le repli sur celle que la notification transporte.
        expect(openWindow).toHaveBeenCalledWith('/achievements')
    })

    it.each([
        ['une autre origine', 'https://evil.example/workouts/12'],
        ['une adresse sans schéma d’origine', '//evil.example/workouts/12'],
        ['javascript:', 'javascript:alert(1)'],
        ['une adresse impossible à lire', 'http://['],
        ['un chemin à double barre oblique', '/.//evil.example/x'],
        ['une adresse de l’origine à double barre oblique', `${self.location.origin}//evil.example`],
    ])('refuse %s, portée par la notification ou par le bouton', async (_nom, destination) => {
        for (const evenement of [{ data: { url: destination } }, { action: destination, data: { url: '/' } }]) {
            const fenetre = fenetreCliente()
            fenetresOuvertes.push(fenetre)

            const { close, waited } = clicked(evenement)
            await Promise.all(waited)

            // Le bouton d’une notification porte une adresse que le serveur a
            // écrite : le worker ne la suit que sur son origine.
            expect(close).toHaveBeenCalled()
            expect(openWindow).not.toHaveBeenCalled()
            expect(fenetre.navigate).not.toHaveBeenCalled()

            fenetresOuvertes.length = 0
        }
    })

    it('suit une adresse absolue de son origine, rendue en chemin', async () => {
        const { waited } = clicked({ data: { url: `${self.location.origin}/stats?a=1#b` } })
        await Promise.all(waited)

        expect(openWindow).toHaveBeenCalledWith('/stats?a=1#b')
    })

    it('retombe sur l’accueil quand la notification ne transporte rien', async () => {
        const { waited } = clicked({})
        await Promise.all(waited)

        expect(openWindow).toHaveBeenCalledWith('/')
    })
})

describe('abonnement remplacé ou retiré par le navigateur', () => {
    it('écoute pushsubscriptionchange', () => {
        // Sans cet écouteur, un abonnement révoqué ou renouvelé ne se répare
        // jamais : l'appareil cesse de recevoir, et le serveur continue d'écrire
        // vers une adresse morte (#1847).
        expect(listeners.pushsubscriptionchange).toBeTypeOf('function')
    })

    it('confie le renouvellement à waitUntil, avec le gestionnaire de push du worker', () => {
        const waited = []
        const evenement = {
            oldSubscription: { endpoint: 'https://push.example/ancien' },
            newSubscription: { endpoint: 'https://push.example/nouveau' },
            waitUntil: (promesse) => waited.push(promesse),
        }

        listeners.pushsubscriptionchange(evenement)

        // Sans `waitUntil`, le navigateur peut arrêter le worker avant que le
        // serveur n'ait appris la nouvelle adresse.
        expect(renouvelerLAbonnement).toHaveBeenCalledWith(evenement, { pushManager })
        // `toBe` et non `toEqual` : deux promesses quelconques sont égales pour
        // `toEqual`, qui ne compare que des propriétés qu'elles n'ont pas.
        expect(waited).toHaveLength(1)
        expect(waited[0]).toBe(abonnementRenouvele)
    })
})

describe('ouverture d’une page', () => {
    /**
     * Joue le gestionnaire `fetch` sur une requête, comme le navigateur.
     *
     * @param {Request} requete
     * @param {Promise<Response|undefined>|undefined} preloadResponse
     * @returns {{respondWith: import('vitest').Mock, waitUntil: import('vitest').Mock, reponse: () => Promise<unknown>}}
     */
    const demander = (requete, preloadResponse = undefined) => {
        const respondWith = vi.fn()
        const waitUntil = vi.fn()
        listeners.fetch({ request: requete, preloadResponse, respondWith, waitUntil })

        return { respondWith, waitUntil, reponse: () => respondWith.mock.calls[0][0] }
    }

    /**
     * Une navigation, telle que le worker la reçoit : `new Request` refuse le
     * mode `navigate`. De l'origine du worker, la seule dont il voit les
     * navigations.
     */
    const navigation = (chemin, method = 'GET') => ({
        url: `${self.location.origin}${chemin}`,
        method,
        mode: 'navigate',
    })

    beforeEach(() => {
        matchPrecache.mockClear()
    })

    it.each(['/', '/dashboard', '/workouts/12'])('prend en charge la navigation vers %s', (chemin) => {
        // Elle passait au réseau sans le worker : sans réseau, le navigateur
        // affichait sa page d'erreur, et l'application installée ne se
        // rouvrait pas (#1966).
        expect(demander(navigation(chemin)).respondWith).toHaveBeenCalledTimes(1)
    })

    /*
     * La page du precache n'est plus rendue telle quelle (#2048, partie F) :
     * un fichier statique, sans les en-têtes que Laravel pose sur une page. Le
     * worker la marque de sa raison et l'enveloppe de ceux de l'application,
     * et de rien d'autre.
     */
    it('sert la page « hors ligne » du precache, marquée et enveloppée, quand le réseau ne répond pas', async () => {
        const { reponse } = demander(navigation('/dashboard'), Promise.reject(new TypeError('Failed to fetch')))
        const servie = await reponse()

        expect(matchPrecache).toHaveBeenCalledWith('/build/hors-ligne.html')
        await expect(servie.text()).resolves.toBe(
            '<!DOCTYPE html><html data-raison="reseau" lang="fr"><body>Pas de réseau</body></html>',
        )
        expect(servie.headers.get('content-security-policy')).toBe(EN_TETES_DE_LA_COQUILLE['Content-Security-Policy'])
        expect(servie.headers.get('x-frame-options')).toBe('SAMEORIGIN')
        expect(servie.headers.get('etag')).toBeNull()
    })

    it('rend l’erreur du navigateur quand la page « hors ligne » ne se lit pas au precache', async () => {
        matchPrecache.mockRejectedValueOnce(new DOMException('Lecture refusée.', 'UnknownError'))
        const { reponse } = demander(navigation('/dashboard'), Promise.reject(new TypeError('Failed to fetch')))

        await expect(reponse()).resolves.toHaveProperty('type', 'error')
    })

    /*
     * Le rappel d'un fournisseur de connexion, le panneau et Horizon n'ont ni
     * délai ni page « hors ligne » : le détail, sur le vrai worker, vit dans
     * navigationsDuWorker.test.js.
     */
    it.each(['/auth/google/callback?code=abc', '/backoffice', '/horizon'])(
        'laisse %s au réseau, sans la page « hors ligne »',
        async (chemin) => {
            const { reponse } = demander(navigation(chemin), Promise.reject(new TypeError('Failed to fetch')))

            await expect(reponse()).resolves.toHaveProperty('type', 'error')
            expect(matchPrecache).not.toHaveBeenCalled()
        },
    )

    // Une adresse qu'aucun autre cas ne visite : le délai levé dure une minute.
    it('écoute les messages des pages : « Attendre la réponse »', () => {
        const port = { postMessage: vi.fn() }
        listeners.message({ data: { type: MESSAGE_ATTENDRE_LA_REPONSE, adresse: '/tools/1rm' }, ports: [port] })

        expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ type: MESSAGE_ATTENDRE_LA_REPONSE, levee: true })
    })

    it('laisse au réseau la page qu’il sert', async () => {
        const accueil = { page: 'accueil' }
        const { reponse } = demander(navigation('/dashboard'), Promise.resolve(accueil))

        await expect(reponse()).resolves.toBe(accueil)
        expect(matchPrecache).not.toHaveBeenCalled()
    })

    /*
     * Le navigateur n'attend la réponse préchargée que tant que le worker
     * vit : remise à `waitUntil`, elle va jusqu'à son règlement, et son échec,
     * rattrapé, ne compte pas comme un rejet du gestionnaire (#2048).
     */
    it('tient la réponse préchargée jusqu’à son règlement, échec rattrapé', async () => {
        const { waitUntil, reponse } = demander(
            navigation('/dashboard'),
            Promise.reject(new TypeError('Failed to fetch')),
        )

        expect(waitUntil).toHaveBeenCalledTimes(2)
        await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined()
        await expect(reponse().then((servie) => servie.text())).resolves.toContain('data-raison="reseau"')
    })

    it('ne remet rien à waitUntil quand le navigateur n’a rien préchargé', () => {
        expect(demander(navigation('/goals')).waitUntil).not.toHaveBeenCalled()
    })

    /*
     * Une page de la salle, elle, tient toujours sa réponse : arrivée après
     * le délai, une redirection se dit à la page (#2048, partie F).
     */
    it('tient la réponse d’une page de la salle même sans préchargement, pour la réponse tardive', () => {
        expect(demander(navigation('/dashboard')).waitUntil).toHaveBeenCalledTimes(1)
    })

    /*
     * La sonde que la page demande au retour du réseau (#2048) dit si le
     * serveur répond : servie par le worker, elle répondrait sans lui. Le
     * worker la laisse au navigateur, ni gardée ni servie hors ligne ; le
     * precache, lui, ne liste aucune adresse de l'application
     * (`ServiceWorkerAssetsTest`).
     */
    it('laisse la sonde du serveur au réseau, sans la garder ni la servir hors ligne', () => {
        // L'origine du worker : une sonde d'ailleurs ne serait pas la nôtre.
        const sonde = new Request(new URL(ADRESSE_DE_LA_SONDE, self.location.origin), {
            cache: 'no-store',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
        })
        const { respondWith, waitUntil } = demander(sonde)

        expect(sonde.mode).not.toBe('navigate')
        expect(respondWith).not.toHaveBeenCalled()
        expect(waitUntil).not.toHaveBeenCalled()
        expect(matchPrecache).not.toHaveBeenCalled()
    })

    it('ne touche pas à un formulaire posté', () => {
        expect(demander(navigation('/logout', 'POST')).respondWith).not.toHaveBeenCalled()
    })

    it('active le préchargement des navigations à l’activation', async () => {
        navigationPreload.enable.mockClear()
        vi.stubGlobal('caches', {})
        const attendu = []
        listeners.activate({ waitUntil: (promesse) => attendu.push(promesse) })
        await Promise.all(attendu)
        vi.unstubAllGlobals()

        expect(navigationPreload.enable).toHaveBeenCalledTimes(1)
        expect(attendu).toHaveLength(2)
    })
})

describe('un actif construit', () => {
    /** Un magasin de caches qui ne connaît que `connus`, par adresse. */
    const magasinAvec = (connus = {}) => {
        const cache = {
            match: vi.fn(async (requete) => connus[requete.url]),
            put: vi.fn(async () => undefined),
            keys: vi.fn(async () => []),
            delete: vi.fn(async () => true),
        }

        return { open: vi.fn(async () => cache), match: vi.fn(async () => undefined) }
    }

    const demanderUnActif = (adresse) => {
        const respondWith = vi.fn()
        listeners.fetch({ request: new Request(adresse), respondWith, waitUntil: vi.fn() })

        return respondWith
    }

    afterEach(() => {
        vi.unstubAllGlobals()
        getCacheKeyForURL.mockReset()
        getCacheKeyForURL.mockReturnValue(undefined)
    })

    /*
     * La route du precache, posée par `precacheAndRoute` avant l'écouteur du
     * worker, a déjà répondu : un second `respondWith` levait
     * `InvalidStateError` à chaque actif précaché.
     */
    it('laisse à la route du precache un actif qu’il a, sans second respondWith', () => {
        const adresse = `${self.location.origin}/build/assets/main-Ab12.js`
        vi.stubGlobal('caches', magasinAvec())
        getCacheKeyForURL.mockImplementation((url) => (url === adresse ? adresse : undefined))

        expect(demanderUnActif(adresse)).not.toHaveBeenCalled()
        expect(getCacheKeyForURL).toHaveBeenCalledWith(adresse)
    })

    it('sert par le cache des actifs un morceau que le precache n’a pas', async () => {
        const adresse = `${self.location.origin}/build/assets/Stats-Cd34.js`
        const morceau = { morceau: 'des statistiques' }
        vi.stubGlobal('caches', magasinAvec({ [adresse]: morceau }))

        const respondWith = demanderUnActif(adresse)

        expect(respondWith).toHaveBeenCalledTimes(1)
        await expect(respondWith.mock.calls[0][0]).resolves.toBe(morceau)
    })
})
