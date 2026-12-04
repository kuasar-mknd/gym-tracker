/**
 * Les navigations lentes, gardées chez nous : une visite d'Inertia ou le
 * chargement du document qui dépasse `SEUIL_EN_MS` part vers
 * `navigations-lentes.store`, que le panneau lit. C'est ce que le relevé des
 * temps (`releveDesTemps.js`) n'envoie jamais : lui reste sur l'appareil, et
 * dort sans `Server-Timing` ; celui-ci a ses propres écouteurs et ne dépend
 * pas de lui.
 *
 * La durée va du `before` d'une visite au premier plan (ni préchargée, ni
 * asynchrone, ni partielle) à la première image peinte après son `navigate`,
 * comme la mesure du relevé ; le document, du début de la navigation à la
 * première image après la page initiale. Les phases se lisent dans
 * `PerformanceResourceTiming` : l'attente du worker, la connexion, la réponse
 * du serveur, ce qui sépare la fin de la réponse de l'affichage, et les
 * fichiers de `/build/` chargés pendant la navigation.
 *
 * Une page est un composant d'Inertia (`Workouts/Show`), jamais une adresse :
 * aucun identifiant ne part. Une fois par page et par document, dix au plus,
 * et rien hors ligne, en économie de données, ni pour une navigation pendant
 * laquelle l'onglet a quitté l'écran, dont les images ne se peignent plus.
 * Un envoi qui échoue se tait : rapporter une lenteur ne doit pas en causer.
 */
import { tempsDuServeur } from '@/Utils/releveDesTemps'

/** La durée à partir de laquelle une navigation est lente, la même que celle de la route. */
export const SEUIL_EN_MS = 1000

/** Les rapports d'un document, au plus. */
export const LIMITE_PAR_PAGE = 10

/** L'attente avant de lire les entrées : celle d'une requête arrive parfois après l'affichage. */
export const ATTENTE_DES_ENTREES_EN_MS = 250

const TYPES_DE_CONNEXION = ['slow-2g', '2g', '3g', '4g']

const FICHIERS_DE_LA_PAGE = ['script', 'link', 'css', 'other']

const REQUETES_DE_LA_PAGE = ['xmlhttprequest', 'fetch']

export const envoyerParFetch = (charge) =>
    fetch(route('navigations-lentes.store'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]')?.content || '',
        },
        body: JSON.stringify(charge),
        keepalive: true,
    })

/** Une durée en millisecondes entière, ou `null` quand elle manque ou n'a pas de sens. */
const entier = (valeur) => (Number.isFinite(valeur) && valeur >= 0 ? Math.round(valeur) : null)

/**
 * La visite qu'on mesure : au premier plan, ni préchargée, ni asynchrone, ni
 * partielle (les props différées en sont).
 */
const estUneVisiteAuPremierPlan = (visite) =>
    !visite.prefetch &&
    !visite.async &&
    (visite.only?.length ?? 0) === 0 &&
    (visite.except?.length ?? 0) === 0 &&
    (visite.reset?.length ?? 0) === 0

/** L'adresse d'une visite telle que son entrée la nomme : absolue, sans fragment. */
const adresseDeLaVisite = (visite, fenetre) => {
    try {
        const url = new URL(String(visite.url), fenetre.location.href)

        url.hash = ''

        return url.href
    } catch {
        return null
    }
}

/**
 * Les phases que lit l'entrée de la requête (ou du document), toutes
 * `null` quand l'entrée manque : une page servie sans requête, ou un tampon de
 * performance plein.
 *
 * @param {PerformanceResourceTiming|PerformanceNavigationTiming|undefined} entree
 * @param {number} instantDuNavigate
 */
const phasesDe = (entree, instantDuNavigate) => {
    if (!entree) {
        return {
            attente_du_worker_ms: null,
            connexion_ms: null,
            reponse_du_serveur_ms: null,
            temps_du_serveur_ms: null,
            avant_affichage_ms: null,
        }
    }

    return {
        attente_du_worker_ms: entree.workerStart > 0 ? entier(entree.workerStart - entree.startTime) : null,
        connexion_ms:
            entree.connectEnd > entree.connectStart && entree.connectStart > 0
                ? entier(entree.connectEnd - entree.connectStart)
                : null,
        reponse_du_serveur_ms:
            entree.requestStart > 0 && entree.responseStart >= entree.requestStart
                ? entier(entree.responseStart - entree.requestStart)
                : null,
        temps_du_serveur_ms: entier(tempsDuServeur(entree.serverTiming).app),
        avant_affichage_ms: entree.responseEnd > 0 ? entier(instantDuNavigate - entree.responseEnd) : null,
    }
}

/**
 * Les fichiers de `/build/` demandés entre deux instants : leur nombre, et
 * le temps qu'ils ont tenu, du premier départ à la dernière fin.
 */
const fichiersCharges = (performance, origine, depuis, jusqua) => {
    const entrees = performance.getEntriesByType('resource').filter((entree) => {
        if (
            !FICHIERS_DE_LA_PAGE.includes(entree.initiatorType) ||
            entree.startTime < depuis ||
            entree.startTime > jusqua
        ) {
            return false
        }

        try {
            const url = new URL(entree.name)

            return url.origin === origine && url.pathname.startsWith('/build/')
        } catch {
            return false
        }
    })

    if (entrees.length === 0) {
        return { fichiers: 0, fichiers_ms: null }
    }

    const debut = Math.min(...entrees.map((entree) => entree.startTime))
    const fin = Math.max(...entrees.map((entree) => entree.responseEnd))

    return { fichiers: Math.min(entrees.length, 65535), fichiers_ms: entier(fin - debut) }
}

/**
 * Installe le rapporteur, depuis `main.js`, avant `createInertiaApp` : le
 * `navigate` de la page initiale ne vient qu'après.
 *
 * @param {{routeur: object, fenetre?: Window, envoyer?: (charge: object) => Promise<unknown>}} options
 * @returns {{desinstaller: () => void}|null}
 */
export const installerLeRapporteurDeNavigationsLentes = ({
    routeur,
    fenetre = globalThis.window,
    envoyer = envoyerParFetch,
}) => {
    const performance = fenetre?.performance

    if (typeof performance?.getEntriesByType !== 'function' || typeof performance.now !== 'function') {
        return null
    }

    const origine = fenetre.location.origin
    const retraits = []
    const visitees = new Set()
    const rapportees = new Set()
    let envoyes = 0
    let precedente = null
    let enCours = null
    let dernierMasquage = fenetre.document?.hidden ? performance.now() : null

    const surLaVisibilite = () => {
        if (fenetre.document.hidden) {
            dernierMasquage = performance.now()
        }
    }

    fenetre.document?.addEventListener('visibilitychange', surLaVisibilite)
    retraits.push(() => fenetre.document?.removeEventListener('visibilitychange', surLaVisibilite))

    /** Hors ligne ou en économie de données, rien ne part. */
    const peutEnvoyer = () => fenetre.navigator.onLine !== false && fenetre.navigator.connection?.saveData !== true

    const appareil = () => {
        const type = fenetre.navigator.connection?.effectiveType

        return {
            worker_controle: (fenetre.navigator.serviceWorker?.controller ?? null) !== null,
            installee:
                fenetre.navigator.standalone === true ||
                fenetre.matchMedia?.('(display-mode: standalone)')?.matches === true,
            reseau: TYPES_DE_CONNEXION.includes(type) ? type : null,
        }
    }

    /**
     * Décide, une fois la navigation peinte, si elle part : lente, vue de
     * l'écran, pas déjà rapportée, sous la limite. La lecture des entrées
     * attend un peu, la requête d'une visite arrivant parfois après l'image.
     */
    const terminer = ({
        type,
        destination,
        origineDeLaPage,
        debut,
        instantDuNavigate,
        entree,
        seanceEnCours,
        premierPassage,
    }) => {
        const fin = performance.now()
        const duree = fin - debut

        if (
            fenetre.document.hidden ||
            (dernierMasquage !== null && dernierMasquage >= debut) ||
            duree < SEUIL_EN_MS ||
            rapportees.has(destination) ||
            envoyes >= LIMITE_PAR_PAGE
        ) {
            return
        }

        rapportees.add(destination)
        envoyes++

        fenetre.setTimeout(() => {
            if (!peutEnvoyer()) {
                return
            }

            Promise.resolve()
                .then(() =>
                    envoyer({
                        type,
                        destination,
                        origine: origineDeLaPage,
                        duree_ms: Math.round(duree),
                        ...phasesDe(entree(), instantDuNavigate),
                        peinture_ms: entier(fin - instantDuNavigate),
                        ...fichiersCharges(performance, origine, debut, instantDuNavigate),
                        premier_passage: premierPassage,
                        seance_en_cours: seanceEnCours,
                        ...appareil(),
                    }),
                )
                .catch(() => {})
        }, ATTENTE_DES_ENTREES_EN_MS)
    }

    /** La première image peinte après la nouvelle page : le premier rappel précède sa peinture, le second la suit. */
    const apresLaPeinture = (rappel) => {
        if (typeof fenetre.requestAnimationFrame === 'function') {
            fenetre.requestAnimationFrame(() => fenetre.requestAnimationFrame(rappel))
        } else {
            fenetre.setTimeout(rappel, 0)
        }
    }

    retraits.push(
        routeur.on('before', (evenement) => {
            const visite = evenement.detail.visit

            if (estUneVisiteAuPremierPlan(visite)) {
                enCours = { id: visite.id, debut: performance.now(), adresse: adresseDeLaVisite(visite, fenetre) }
            }
        }),
    )

    retraits.push(
        routeur.on('navigate', (evenement) => {
            const { page, type, visitId } = evenement.detail
            const destination = page?.component
            const instantDuNavigate = performance.now()
            const premierPassage = !visitees.has(destination)
            const seanceEnCours = (page?.props?.auth?.user?.active_workout ?? null) !== null
            const origineDeLaPage = precedente

            precedente = typeof destination === 'string' ? destination : null
            visitees.add(destination)

            if (typeof destination !== 'string') {
                return
            }

            if (type === 'initial') {
                const document = performance.getEntriesByType('navigation')[0]

                apresLaPeinture(() =>
                    terminer({
                        type: 'document',
                        destination,
                        origineDeLaPage: null,
                        debut: 0,
                        instantDuNavigate,
                        entree: () => document,
                        seanceEnCours,
                        premierPassage,
                    }),
                )

                return
            }

            if (type !== 'visit' || enCours === null || enCours.id !== visitId) {
                return
            }

            const { debut, adresse } = enCours

            enCours = null

            apresLaPeinture(() =>
                terminer({
                    type: 'visite',
                    destination,
                    origineDeLaPage,
                    debut,
                    instantDuNavigate,
                    entree: () =>
                        performance
                            .getEntriesByName(adresse ?? '', 'resource')
                            .find(
                                (entree) =>
                                    REQUETES_DE_LA_PAGE.includes(entree.initiatorType) && entree.startTime >= debut - 1,
                            ),
                    seanceEnCours,
                    premierPassage,
                }),
            )
        }),
    )

    retraits.push(
        routeur.on('finish', (evenement) => {
            if (enCours !== null && enCours.id === evenement.detail.visit?.id) {
                enCours = null
            }
        }),
    )

    return { desinstaller: () => retraits.splice(0).forEach((retirer) => retirer?.()) }
}
