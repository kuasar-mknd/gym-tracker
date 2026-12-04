import { auRepos } from '@/Utils/auRepos'

/**
 * Charge à l'avance le code des quatre pages de la barre du bas.
 *
 * Le premier passage sur une page, dans un document, demande son code : sur un
 * iPhone, le relevé des temps y a mesuré 2,6 s, avec un serveur qui répondait en
 * 60 ms, contre 0,15 s aux passages suivants, quand les modules sont déjà en
 * mémoire. Les charger une fois la page affichée, l'un après l'autre, rend le
 * premier toucher aussi court que les suivants.
 *
 * Rien n'est exécuté avant `DELAI_AVANT_LE_PRECHARGEMENT_MS` : l'accueil se
 * peint d'abord. Rien ne part hors ligne ni quand l'appareil économise les
 * données. Les graphiques ne sont pas touchés : ils restent hors du precache
 * (décision 9) et se demandent à l'ouverture de la page.
 */

export const DELAI_AVANT_LE_PRECHARGEMENT_MS = 1500
export const DELAI_ENTRE_DEUX_PAGES_MS = 300

/** Les pages que la barre du bas ouvre, par leur nom Inertia. */
export const PAGES_DES_ONGLETS = ['Dashboard', 'Workouts/Index', 'Stats/Index', 'Profile/Index']

/**
 * @param {{
 *   charger: (nom: string) => Promise<unknown>,
 *   pages?: string[],
 *   fenetre?: Window,
 * }} options
 * @returns {() => void} arrête ce qui reste à charger
 */
export const precharger = ({ charger, pages = PAGES_DES_ONGLETS, fenetre = window }) => {
    const navigateur = fenetre.navigator

    if (navigateur?.onLine === false || navigateur?.connection?.saveData === true) {
        return () => {}
    }

    let minuterie = null
    let arrete = false

    const suivante = (reste) => {
        if (arrete || reste.length === 0) {
            return
        }

        const [nom, ...apres] = reste

        auRepos(() => {
            if (arrete) {
                return
            }

            Promise.resolve()
                .then(() => charger(nom))
                .catch(() => {})
                .finally(() => {
                    minuterie = fenetre.setTimeout(() => suivante(apres), DELAI_ENTRE_DEUX_PAGES_MS)
                })
        })
    }

    minuterie = fenetre.setTimeout(() => suivante(pages), DELAI_AVANT_LE_PRECHARGEMENT_MS)

    return () => {
        arrete = true
        fenetre.clearTimeout(minuterie)
    }
}
