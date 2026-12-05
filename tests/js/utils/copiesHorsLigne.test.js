import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { creerUneFabriqueEnMemoire } from './baseIndexeeEnMemoire'
import {
    CANAL_DES_COPIES,
    CLEF_DE_L_ANNONCE,
    MAGASIN_DES_PAGES,
    MAGASIN_DE_L_ETAT,
    NOM_DE_LA_BASE,
    TEMOIN,
    TEMOIN_EN_HTTPS,
    creerLeMagasinDesCopies,
    magasinDesCopies,
    ouvrirLaBaseDuNavigateur,
    oublierLesCopiesAvantUnEnvoi,
} from '@/Utils/copiesHorsLigne'
import { CLEF_DU_DERNIER_PRECHAUFFAGE } from '@/Utils/dernierPrechauffage'
import { CLEF_DES_ECRITURES_ACCEPTEES, noterUneEcritureAcceptee } from '@/Utils/ecrituresAcceptees'
import { CLEF_DU_TITULAIRE_DE_L_APPAREIL } from '@/Utils/historiqueDuCompte'
import { PLAFOND_DES_COPIES_EN_OCTETS, VERSION_DU_CONTRAT } from '@/Utils/pagesGardees'

/**
 * Le magasin des copies hors ligne (#2048, partie D) : chiffrées par la clé
 * du témoin que le serveur pose et efface avec la session, gardées pour un
 * seul compte, et derrière une purge qui fait barrière. La base est celle,
 * en mémoire, de `baseIndexeeEnMemoire.js` (jsdom n'a pas IndexedDB) ; le
 * chiffrement, le `crypto.subtle` de Node, que jsdom laisse passer.
 */

/** Une clé de 32 octets tirés au hasard, en base64url, comme le serveur la tire. */
const cleAuHasard = () =>
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')

/**
 * Pose le témoin comme le navigateur le garde : un nom `__Host-` n'est admis
 * que `Secure`, sur `/`.
 *
 * @param {string} cle
 */
const poserLeTemoin = (cle, nom = TEMOIN) => {
    document.cookie = `${nom}=${cle}; path=/${nom === TEMOIN_EN_HTTPS ? '; secure' : ''}`
}

const retirerLeTemoin = () => {
    document.cookie = `${TEMOIN}=; path=/; max-age=0`
    document.cookie = `${TEMOIN_EN_HTTPS}=; path=/; secure; max-age=0`
}

/** @param {number | string} compte */
const poserLeTitulaire = (compte) => localStorage.setItem(CLEF_DU_TITULAIRE_DE_L_APPAREIL, `compte:${compte}`)

/**
 * Une page d'Inertia d'un compte, telle qu'une réponse complète la donne.
 *
 * @param {{ compte?: number, url?: string, component?: string, props?: object, deferredProps?: object, seanceEnCours?: number | null, encryptHistory?: boolean }} [options]
 */
const pageDe = ({
    compte = 7,
    url = '/dashboard',
    component = 'Dashboard',
    props = {},
    deferredProps,
    seanceEnCours = null,
    encryptHistory = true,
} = {}) => ({
    component,
    url,
    version: 'version-des-actifs',
    encryptHistory,
    clearHistory: false,
    props: {
        auth: {
            user: {
                id: compte,
                name: 'Camille Horsligne',
                email: 'camille.horsligne@example.org',
                active_workout: seanceEnCours === null ? null : { id: seanceEnCours, name: 'Séance du jour' },
            },
        },
        errors: {},
        ...props,
    },
    ...(deferredProps === undefined ? {} : { deferredProps }),
})

/** La séance `identifiant`, page gardée. */
const pageDeLaSeance = (identifiant, options = {}) =>
    pageDe({ url: `/workouts/${identifiant}`, component: 'Workouts/Show', ...options })

let fabrique
let onglets = []
let instant

/**
 * Un onglet de la page : son magasin, sur la base de l'appareil.
 *
 * @param {object} [moyens]
 */
const ouvrirUnOnglet = (moyens = {}) => {
    const onglet = creerLeMagasinDesCopies({
        ouvrirLaBase: () => ouvrirLaBaseDuNavigateur(fabrique),
        horloge: () => instant,
        ...moyens,
    })

    onglets.push(onglet)

    return onglet
}

const copiesRangees = () => fabrique.enregistrements(NOM_DE_LA_BASE, MAGASIN_DES_PAGES)
const cheminsRanges = () => [...copiesRangees().keys()].sort()
const etatRange = () => fabrique.enregistrements(NOM_DE_LA_BASE, MAGASIN_DE_L_ETAT).get('etat')

/**
 * Un chiffrement que le test retient : l'écriture qui chiffre attend que le
 * test la libère, pendant qu'un autre onglet agit.
 */
const chiffrementRetenu = () => {
    let liberer
    const retenue = new Promise((resoudre) => {
        liberer = resoudre
    })
    const appels = []

    return {
        subtle: {
            digest: (...arguments_) => crypto.subtle.digest(...arguments_),
            importKey: (...arguments_) => crypto.subtle.importKey(...arguments_),
            decrypt: (...arguments_) => crypto.subtle.decrypt(...arguments_),
            encrypt: async (...arguments_) => {
                appels.push(arguments_)
                await retenue

                return crypto.subtle.encrypt(...arguments_)
            },
        },
        enCours: () => vi.waitFor(() => expect(appels.length).toBeGreaterThan(0)),
        liberer: () => liberer(),
    }
}

/**
 * Une fenêtre sans `BroadcastChannel`, dont les évènements ne viennent que de
 * `evenements` : un onglet que les annonces des autres n'atteignent pas tant
 * que le test ne les relaie pas.
 *
 * @param {EventTarget} evenements
 */
const fenetreSansCanal = (evenements = new EventTarget()) => ({
    document,
    localStorage,
    addEventListener: (...arguments_) => evenements.addEventListener(...arguments_),
    removeEventListener: (...arguments_) => evenements.removeEventListener(...arguments_),
})

/** Tout ce que la base garde, en texte : ce qu'un autre programme de l'appareil lirait. */
const toutCeQueLaBaseGarde = () =>
    JSON.stringify(
        [...copiesRangees().values(), etatRange()].map((enregistrement) =>
            Object.fromEntries(
                Object.entries(enregistrement ?? {}).map(([cle, valeur]) => [
                    cle,
                    valeur instanceof Uint8Array || Object.prototype.toString.call(valeur) === '[object ArrayBuffer]'
                        ? new TextDecoder('latin1').decode(valeur)
                        : valeur,
                ]),
            ),
        ),
    )

beforeEach(() => {
    fabrique = creerUneFabriqueEnMemoire()
    instant = Date.parse('2026-10-12T18:04:00Z')
    localStorage.clear()
    retirerLeTemoin()
})

afterEach(async () => {
    await Promise.all(onglets.map((onglet) => onglet.fermer()))
    onglets = []
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    retirerLeTemoin()
})

describe('le chiffrement', () => {
    it('rend la page écrite, et ne garde en clair que le chemin, le composant, les dates et l’empreinte', async () => {
        const cle = cleAuHasard()
        const ziggy = { url: 'https://app.example.org', routes: { 'tools.wilks': { uri: 'tools/wilks' } } }
        const page = pageDe({ props: { recentWorkouts: [{ name: 'Jambes du mardi', notes: 'Genou fragile' }] } })
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cle)
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(page, { ziggy })).toBe('ecrite')

        const lue = await onglet.lireUneCopie('/dashboard')

        // Le flash de la page, un message d'un instant, ne se garde pas.
        expect(lue.page).toEqual({ ...page, flash: {} })
        expect(lue.ziggy).toEqual(ziggy)
        expect(lue.copieDu).toBe(instant)

        const [copie] = copiesRangees().values()

        expect(Object.keys(copie).sort()).toEqual([
            'chemin',
            'chiffre',
            'composant',
            'copieDu',
            'ecriteLe',
            'empreinte',
            'iv',
        ])
        expect(copie).toMatchObject({
            chemin: '/dashboard',
            composant: 'Dashboard',
            copieDu: instant,
            ecriteLe: instant,
        })
        expect(etatRange()).toEqual({
            ouvert: true,
            compte: '7',
            empreinte: copie.empreinte,
            contrat: VERSION_DU_CONTRAT,
            empreintesFermees: [],
            dernierRejeu: null,
        })

        const garde = toutCeQueLaBaseGarde()

        for (const secret of [
            'Camille',
            'camille.horsligne',
            'Jambes du mardi',
            'Genou',
            'tools/wilks',
            'Séance',
            cle,
        ]) {
            expect(garde).not.toContain(secret)
        }

        expect(Object.values(localStorage).join('\n')).not.toContain(cle)
    })

    it('tire un vecteur d’initialisation neuf pour chaque écriture', async () => {
        const onglet = ouvrirUnOnglet()
        const vecteurs = new Set()
        const chiffres = new Set()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        for (const url of ['/dashboard', '/dashboard', '/dashboard']) {
            expect(await onglet.ecrireUneCopie(pageDe({ url }))).toBe('ecrite')

            const copie = copiesRangees().get('/dashboard')

            expect(copie.iv).toHaveLength(12)
            vecteurs.add(copie.iv.join(','))
            chiffres.add(new TextDecoder('latin1').decode(copie.chiffre))
        }

        expect(await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))).toBe('ecrite')
        vecteurs.add(copiesRangees().get('/tools').iv.join(','))

        expect(vecteurs.size).toBe(4)
        expect(chiffres.size).toBe(3)
    })

    it('refuse une copie déplacée sous un autre chemin : le chemin est authentifié', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDeLaSeance(4, { seanceEnCours: 4 }))
        await onglet.ecrireUneCopie(pageDeLaSeance(5, { seanceEnCours: 4 }))

        expect((await onglet.lireUneCopie('/workouts/5'))?.page.url).toBe('/workouts/5')

        copiesRangees().set('/workouts/5', { ...copiesRangees().get('/workouts/4'), chemin: '/workouts/5' })

        expect(await onglet.lireUneCopie('/workouts/5')).toBeNull()
        expect((await onglet.lireUneCopie('/workouts/4'))?.page.url).toBe('/workouts/4')
    })

    it('refuse une copie rangée pour un autre compte : le compte est authentifié', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        etatRange().compte = '8'
        poserLeTitulaire(8)

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
    })

    it('refuse une clé fausse, même quand l’état porte son empreinte', async () => {
        const vraie = cleAuHasard()
        const fausse = cleAuHasard()
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(vraie)
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const autreAppareil = creerUneFabriqueEnMemoire()
        const faussaire = ouvrirUnOnglet({ ouvrirLaBase: () => ouvrirLaBaseDuNavigateur(autreAppareil) })

        poserLeTemoin(fausse)
        await faussaire.ecrireUneCopie(pageDe())

        const empreinteDeLaFausse = autreAppareil
            .enregistrements(NOM_DE_LA_BASE, MAGASIN_DE_L_ETAT)
            .get('etat').empreinte

        etatRange().empreinte = empreinteDeLaFausse
        copiesRangees().get('/dashboard').empreinte = empreinteDeLaFausse

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
    })
})

describe('la clé du témoin', () => {
    it('sans témoin, ou sous une autre forme, rien ne s’écrit ni ne s’ouvre', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('sans-cle')

        poserLeTemoin('pas-une-cle')

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('sans-cle')
        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(fabrique.ouvertures()).toBe(1)
        expect(copiesRangees().size).toBe(0)
    })

    it('se lit aussi sous son nom réservé à HTTPS', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard(), TEMOIN_EN_HTTPS)
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
        expect(await onglet.lireUneCopie('/dashboard')).not.toBeNull()
    })

    it('partie, ne fait plus rien lire, et le magasin se purge en fermant la clé', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const empreinte = etatRange().empreinte

        retirerLeTemoin()

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({
            ouvert: false,
            compte: null,
            empreinte: null,
            empreintesFermees: [empreinte],
        })
    })

    it('fermée par la purge, ne fait plus rien écrire ni lire, même reposée par une réponse en vol', async () => {
        const cle = cleAuHasard()
        const premier = ouvrirUnOnglet()
        const second = ouvrirUnOnglet()

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        expect(await premier.ecrireUneCopie(pageDe())).toBe('ecrite')

        await premier.oublierLesCopies({ fermerLeTemoin: true })
        await vi.waitFor(() => expect(second.generationCourante()).toBe(1))
        retirerLeTemoin()
        poserLeTemoin(cle)

        expect(await second.ecrireUneCopie(pageDe())).toBe('cle-fermee')
        expect(await premier.ecrireUneCopie(pageDe())).toBe('cle-fermee')
        expect(await second.lireUneCopie('/dashboard')).toBeNull()
        expect(copiesRangees().size).toBe(0)
        expect(etatRange().ouvert).toBe(false)

        poserLeTemoin(cleAuHasard())

        expect(await second.ecrireUneCopie(pageDe())).toBe('ecrite')
    })

    it('fermée par la déconnexion avant que le magasin lui ait été ouvert, ne l’ouvre jamais', async () => {
        const cle = cleAuHasard()
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        await onglet.oublierLesCopies({ fermerLeTemoin: true })

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('cle-fermee')
    })

    it('relevée avant qu’une réponse l’efface, se ferme encore après, même jamais ouverte', async () => {
        const cle = cleAuHasard()
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        await onglet.oublierLesCopies({ fermerLEtat: false })

        const relevee = onglet.empreinteDuTemoin()

        // Lu tout de suite : le témoin effacé ensuite ne change pas ce qui a été relevé.
        retirerLeTemoin()
        await onglet.oublierLesCopies({ fermerLeTemoin: true, fermerAussi: relevee })
        poserLeTemoin(cle)

        expect(await relevee).toMatch(/^[A-Za-z0-9_-]{22}$/)
        expect(etatRange().empreintesFermees).toEqual([await relevee])
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('cle-fermee')
    })

    it('ne se relève pas sans témoin ni chiffrement, et rien ne se ferme alors en plus', async () => {
        const onglet = ouvrirUnOnglet()

        expect(await onglet.empreinteDuTemoin()).toBeNull()

        poserLeTemoin(cleAuHasard())
        expect(await ouvrirUnOnglet({ subtle: null }).empreinteDuTemoin()).toBeNull()

        await onglet.oublierLesCopies({ fermerAussi: Promise.reject(new Error('relevé impossible')) })
        expect(etatRange()).toMatchObject({ ouvert: false, empreintesFermees: [] })
    })

    it('changée pendant l’écriture, fait refuser l’écriture dans sa transaction', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const ecriture = onglet.ecrireUneCopie(pageDe())

        poserLeTemoin(cleAuHasard())

        expect(await ecriture).toBe('cle-changee')
        expect(copiesRangees().size).toBe(0)
    })

    it('d’une session plus récente, purge le magasin à la lecture sans fermer l’ancienne', async () => {
        const ancienne = cleAuHasard()
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(ancienne)
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        poserLeTemoin(cleAuHasard())

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false, empreintesFermees: [] })
    })
})

describe('la clé fermée avant un envoi', () => {
    it('ne se rouvre pas pour la réponse en vol d’un autre onglet, même sans réponse à l’envoi', async () => {
        const autre = ouvrirUnOnglet()
        const supprime = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        expect(await autre.ecrireUneCopie(pageDe())).toBe('ecrite')

        // La suppression du compte part : les copies s'oublient, la clé fermée. Sa réponse ne vient pas.
        expect(await supprime.oublierLesCopies({ fermerLeTemoin: true })).toBe(true)
        expect(copiesRangees().size).toBe(0)

        // La réponse d'une visite que l'autre onglet avait lancée avant arrive.
        expect(await autre.ecrireUneCopie(pageDe())).toBe('cle-fermee')
        expect(await supprime.lireUneCopie('/dashboard')).toBeNull()
        expect(copiesRangees().size).toBe(0)
    })

    it('se rouvre quand le serveur refuse l’envoi, la session vivante, et la réponse suivante la rouvre', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const empreinte = onglet.empreinteDuTemoin()
        const purge = onglet.oublierLesCopies({ fermerLeTemoin: true })
        const generation = onglet.generationCourante()

        await purge
        expect(etatRange().empreintesFermees).toEqual([await empreinte])
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('cle-fermee')

        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation })).toBe(true)
        expect(etatRange()).toMatchObject({ ouvert: false, empreintesFermees: [] })
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation })).toBe(false)
    })

    it('ne se rouvre ni après une autre purge, ni pour une autre clé, un autre titulaire ou sans empreinte', async () => {
        const onglet = ouvrirUnOnglet()
        const cle = cleAuHasard()

        poserLeTemoin(cle)
        poserLeTitulaire(7)

        const empreinte = onglet.empreinteDuTemoin()
        const purge = onglet.oublierLesCopies({ fermerLeTemoin: true })
        const generation = onglet.generationCourante()

        await purge

        // Une déconnexion est partie depuis : elle a fermé la clé, et rien ne la rouvre.
        await onglet.oublierLesCopies({ fermerLeTemoin: true })
        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation })).toBe(false)

        const plusTard = onglet.generationCourante()

        poserLeTitulaire(8)
        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation: plusTard })).toBe(false)
        poserLeTitulaire(7)
        poserLeTemoin(cleAuHasard())
        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation: plusTard })).toBe(false)
        poserLeTemoin(cle)
        expect(await onglet.rouvrirLaCle({ empreinte: null, compte: '7', generation: plusTard })).toBe(false)
        expect(await onglet.rouvrirLaCle({ empreinte, compte: null, generation: plusTard })).toBe(false)
        expect(await ouvrirUnOnglet({ subtle: null }).rouvrirLaCle({ empreinte, compte: '7', generation: 0 })).toBe(
            false,
        )
        expect(etatRange().empreintesFermees).toEqual([await empreinte])

        // Chaque refus tenait à sa condition : tout rétabli, sous la génération d'après la dernière purge, elle se rouvre.
        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation: plusTard })).toBe(true)
    })

    it('ne se rouvre pas quand un autre onglet a purgé depuis', async () => {
        const onglet = ouvrirUnOnglet()
        const autre = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const empreinte = onglet.empreinteDuTemoin()
        const purge = onglet.oublierLesCopies({ fermerLeTemoin: true })
        const generation = onglet.generationCourante()

        await purge
        await autre.oublierLesCopies({ fermerLeTemoin: true })
        await vi.waitFor(() => expect(onglet.generationCourante()).toBeGreaterThan(generation))

        expect(await onglet.rouvrirLaCle({ empreinte, compte: '7', generation })).toBe(false)
        expect(etatRange().empreintesFermees).toEqual([await empreinte])
    })
})

describe('la note du dernier préchauffage', () => {
    const note = () => localStorage.getItem(CLEF_DU_DERNIER_PRECHAUFFAGE)
    const noter = () => localStorage.setItem(CLEF_DU_DERNIER_PRECHAUFFAGE, JSON.stringify({ empreinte: 'e', a: 1 }))

    it('s’efface avec les copies, aussitôt, même quand la clé reste ouverte', async () => {
        const onglet = ouvrirUnOnglet()

        noter()
        const purge = onglet.oublierLesCopies({ fermerLEtat: false })

        expect(note()).toBeNull()
        await purge
    })

    it('s’efface quand l’hygiène vide un magasin d’un autre contrat, et reste sinon', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        noter()

        await onglet.entretenir()
        expect(note()).not.toBeNull()

        etatRange().contrat = VERSION_DU_CONTRAT + 1
        await onglet.entretenir()
        expect(note()).toBeNull()
    })
})

describe('le compte', () => {
    it('ne garde que la page d’un compte, dans un historique chiffré, titulaire de l’appareil', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(8)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('autre-titulaire')

        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe({ encryptHistory: false }))).toBe('historique-en-clair')
        expect(await onglet.ecrireUneCopie({ ...pageDe(), props: { auth: { user: null } } })).toBe('sans-compte')
        expect(fabrique.ouvertures()).toBe(0)
    })

    it('change de titulaire pendant l’écriture : l’écriture est refusée dans sa transaction', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const ecriture = onglet.ecrireUneCopie(pageDe())

        poserLeTitulaire(8)

        expect(await ecriture).toBe('autre-titulaire')
        expect(copiesRangees().size).toBe(0)
    })

    it('un autre compte, sous une autre clé, vide d’abord le magasin et ferme l’ancienne clé', async () => {
        const deA = cleAuHasard()
        const premier = ouvrirUnOnglet()
        const second = ouvrirUnOnglet()
        const annonce = vi.fn()

        second.surUnePurge(annonce)
        poserLeTemoin(deA)
        poserLeTitulaire(7)
        await premier.ecrireUneCopie(pageDe())
        await premier.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        const empreinteDeA = etatRange().empreinte

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(8)

        expect(await premier.ecrireUneCopie(pageDe({ compte: 8 }))).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/dashboard'])
        expect(etatRange()).toMatchObject({ ouvert: true, compte: '8', empreintesFermees: [empreinteDeA] })
        await vi.waitFor(() => expect(annonce).toHaveBeenCalledTimes(1))

        poserLeTemoin(deA)
        poserLeTitulaire(7)

        expect(await premier.ecrireUneCopie(pageDe())).toBe('cle-fermee')
        expect(await premier.lireUneCopie('/dashboard')).toBeNull()
    })

    it('change de titulaire sous la même clé : la lecture purge et ferme la clé', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const empreinte = etatRange().empreinte

        poserLeTitulaire(8)

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(etatRange()).toMatchObject({ ouvert: false, empreintesFermees: [empreinte] })
    })
})

describe('la liste blanche', () => {
    it('ne garde ni une page écartée, ni une autre vue d’une page gardée', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe({ url: '/daily-journals', component: 'Journal/Index' }))).toBe(
            'non-gardee',
        )
        expect(await onglet.ecrireUneCopie(pageDe({ url: '/workouts?page=2', component: 'Workouts/Index' }))).toBe(
            'non-gardee',
        )
        expect(await onglet.ecrireUneCopie(pageDe({ url: '/dashboard', component: 'Auth/Login' }))).toBe('non-gardee')
        expect(await onglet.lireUneCopie('https://app.example.org/dashboard')).toBeNull()
        expect(fabrique.ouvertures()).toBe(0)
    })

    /*
     * Aucune écriture ne range une page hors de la liste : la lecture la
     * rejuge quand même, sur le composant en clair. C'est la seconde barrière,
     * celle qui tient si une page sort un jour de la liste et que des copies
     * d'elle restent sur un appareil.
     */
    it('ne lit pas une page hors de la liste, même chiffrée sous la bonne clé et les bonnes données authentifiées', async () => {
        const onglet = ouvrirUnOnglet()
        const cle = cleAuHasard()

        poserLeTemoin(cle)
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')

        const octets = Uint8Array.from(atob(`${cle.replace(/-/g, '+').replace(/_/g, '/')}=`), (lettre) =>
            lettre.charCodeAt(0),
        )
        const cleAes = await crypto.subtle.importKey('raw', octets, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
        const authentifiees = (chemin) => new TextEncoder().encode(`7|${chemin}|${VERSION_DU_CONTRAT}`)
        const accueil = copiesRangees().get('/dashboard')
        const contenu = JSON.parse(
            new TextDecoder().decode(
                await crypto.subtle.decrypt(
                    { name: 'AES-GCM', iv: accueil.iv, additionalData: authentifiees('/dashboard') },
                    cleAes,
                    accueil.chiffre,
                ),
            ),
        )
        const iv = crypto.getRandomValues(new Uint8Array(12))

        contenu.page.component = 'BodyMeasurements/Index'
        contenu.page.url = '/body-measurements'
        contenu.page.props.measurements = [{ weight: 'MESURE-SECRETE' }]
        copiesRangees().set('/body-measurements', {
            ...accueil,
            chemin: '/body-measurements',
            composant: 'BodyMeasurements/Index',
            iv,
            chiffre: await crypto.subtle.encrypt(
                { name: 'AES-GCM', iv, additionalData: authentifiees('/body-measurements') },
                cleAes,
                new TextEncoder().encode(JSON.stringify(contenu)),
            ),
        })

        expect(await onglet.lireUneCopie('/body-measurements')).toBeNull()
        expect((await onglet.lireUneCopie('/dashboard'))?.page.component).toBe('Dashboard')
    })

    it('range l’accueil demandé par la racine sous sa clé normalisée', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe({ url: '/' }))).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/dashboard'])
        expect(await onglet.lireUneCopie('/')).not.toBeNull()
    })
})

describe('la génération', () => {
    it('refuse une écriture différée décidée avant une purge', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const decidee = onglet.generationCourante()

        await onglet.oublierLesCopies()

        expect(onglet.generationCourante()).toBe(decidee + 1)
        expect(await onglet.ecrireUneCopie(pageDe(), { generation: decidee })).toBe('perimee')
        expect(copiesRangees().size).toBe(0)
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
    })

    it('refuse l’écriture en vol quand la purge part pendant son chiffrement', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const ecriture = onglet.ecrireUneCopie(pageDe())
        const purge = onglet.oublierLesCopies({ fermerLEtat: false })

        expect(await ecriture).toBe('perimee')
        expect(await purge).toBe(true)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()?.ouvert).toBe(false)
    })
})

describe('l’annonce aux autres onglets', () => {
    it('passe par BroadcastChannel : l’autre onglet coupe ses écritures et son préchauffage', async () => {
        const premier = ouvrirUnOnglet()
        const second = ouvrirUnOnglet()
        const prechauffage = vi.fn()
        const arretDuSuivi = second.surUnePurge(prechauffage)
        const decidee = second.generationCourante()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        await premier.oublierLesCopies()
        await vi.waitFor(() => expect(prechauffage).toHaveBeenCalledTimes(1))

        expect(second.generationCourante()).toBe(decidee + 1)
        expect(await second.ecrireUneCopie(pageDe(), { generation: decidee })).toBe('perimee')

        arretDuSuivi()
        await premier.oublierLesCopies()
        await second.oublierLesCopies()

        expect(prechauffage).toHaveBeenCalledTimes(1)
    })

    it('ne prend pour une purge que son annonce', async () => {
        const onglet = ouvrirUnOnglet()
        const intrus = new BroadcastChannel(CANAL_DES_COPIES)
        const prechauffage = vi.fn()

        onglet.surUnePurge(prechauffage)
        intrus.postMessage({ type: 'autre-chose' })
        intrus.postMessage('copies-oubliees')
        intrus.postMessage({ type: 'copies-oubliees' })

        await vi.waitFor(() => expect(prechauffage).toHaveBeenCalledTimes(1))
        intrus.close()

        expect(onglet.generationCourante()).toBe(1)
    })

    it('même perdue, ne laisse pas l’écriture en vol d’un autre onglet ranger une clé fermée', async () => {
        const premier = ouvrirUnOnglet({ fenetre: fenetreSansCanal() })
        const retenu = chiffrementRetenu()
        const second = ouvrirUnOnglet({ fenetre: fenetreSansCanal(), subtle: retenu.subtle })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        expect(await premier.ecrireUneCopie(pageDe())).toBe('ecrite')

        const ecriture = second.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        await retenu.enCours()
        await premier.oublierLesCopies({ fermerLeTemoin: true })
        retenu.liberer()

        expect(second.generationCourante()).toBe(0)
        expect(await ecriture).toBe('cle-fermee')
        expect(copiesRangees().size).toBe(0)
    })
})

describe('l’écriture d’une réponse partielle en vol', () => {
    it('ne range rien quand le magasin s’est fermé entre-temps', async () => {
        const premier = ouvrirUnOnglet({ fenetre: fenetreSansCanal() })
        const retenu = chiffrementRetenu()
        const second = ouvrirUnOnglet({ fenetre: fenetreSansCanal(), subtle: retenu.subtle })
        const page = pageDe({ props: { recentPRs: [] } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await premier.ecrireUneCopie(page)

        const completion = second.completerUneCopie(page, ['recentPRs'])

        await retenu.enCours()
        await premier.oublierLesCopies({ fermerLEtat: false })
        retenu.liberer()

        expect(await completion).toBe('etat-ferme')
        expect(copiesRangees().size).toBe(0)
    })

    it('ne recouvre pas une copie récrite entre-temps', async () => {
        const premier = ouvrirUnOnglet()
        const retenu = chiffrementRetenu()
        const second = ouvrirUnOnglet({ subtle: retenu.subtle })
        const page = pageDe({ props: { recentPRs: [] } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await premier.ecrireUneCopie(page)

        const completion = second.completerUneCopie({ ...page, props: { ...page.props, recentPRs: [1] } }, [
            'recentPRs',
        ])

        await retenu.enCours()
        instant += 1000
        await premier.ecrireUneCopie({ ...page, props: { ...page.props, recentPRs: [2] } })
        retenu.liberer()

        expect(await completion).toBe('concurrente')
        expect((await premier.lireUneCopie('/dashboard')).page.props.recentPRs).toEqual([2])
    })

    it('passe sans BroadcastChannel par l’évènement storage, que l’autre onglet reçoit', async () => {
        const evenementsDuSecond = new EventTarget()
        const premier = ouvrirUnOnglet({ fenetre: fenetreSansCanal() })
        const second = ouvrirUnOnglet({ fenetre: fenetreSansCanal(evenementsDuSecond) })
        const prechauffage = vi.fn()
        const ecrire = Storage.prototype.setItem
        const relais = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (cle, valeur) {
            ecrire.call(this, cle, valeur)
            evenementsDuSecond.dispatchEvent(new StorageEvent('storage', { key: cle, newValue: valeur }))
        })

        second.surUnePurge(prechauffage)

        const decidee = second.generationCourante()

        await premier.oublierLesCopies()
        relais.mockRestore()

        expect(prechauffage).toHaveBeenCalledTimes(1)
        expect(second.generationCourante()).toBe(decidee + 1)
        expect(localStorage.getItem(CLEF_DE_L_ANNONCE)).toBeNull()

        evenementsDuSecond.dispatchEvent(new StorageEvent('storage', { key: CLEF_DE_L_ANNONCE, newValue: null }))
        evenementsDuSecond.dispatchEvent(new StorageEvent('storage', { key: 'autre-chose', newValue: '1' }))

        expect(second.generationCourante()).toBe(decidee + 1)
    })
})

describe('le plafond', () => {
    it('garde la séance en cours et les trois séances closes les plus récentes', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        for (const identifiant of [9, 1, 2, 3, 4]) {
            instant += 1000
            expect(await onglet.ecrireUneCopie(pageDeLaSeance(identifiant, { seanceEnCours: 9 }))).toBe('ecrite')
        }

        expect(cheminsRanges()).toEqual(['/workouts/2', '/workouts/3', '/workouts/4', '/workouts/9'])

        instant += 1000
        expect(await onglet.ecrireUneCopie(pageDeLaSeance(1, { seanceEnCours: 9 }))).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/workouts/1', '/workouts/3', '/workouts/4', '/workouts/9'])
    })

    it('fait sortir la plus ancienne d’abord, jamais la séance en cours', async () => {
        const onglet = ouvrirUnOnglet()
        const lourde = (octets) => ({ volumineux: 'x'.repeat(octets) })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const ecrire = async (page) => {
            instant += 1000

            return onglet.ecrireUneCopie(page)
        }

        expect(await ecrire(pageDeLaSeance(9, { seanceEnCours: 9, props: lourde(500_000) }))).toBe('ecrite')
        expect(await ecrire(pageDe({ seanceEnCours: 9, props: lourde(450_000) }))).toBe('ecrite')
        expect(
            await ecrire(
                pageDe({ url: '/workouts', component: 'Workouts/Index', seanceEnCours: 9, props: lourde(450_000) }),
            ),
        ).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/dashboard', '/workouts', '/workouts/9'])

        expect(
            await ecrire(
                pageDe({ url: '/exercises', component: 'Exercises/Index', seanceEnCours: 9, props: lourde(450_000) }),
            ),
        ).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/exercises', '/workouts', '/workouts/9'])

        const volume = [...copiesRangees().values()].reduce(
            (total, copie) => total + copie.chiffre.byteLength + copie.iv.byteLength,
            0,
        )

        expect(volume).toBeLessThanOrEqual(PLAFOND_DES_COPIES_EN_OCTETS)
    })

    it('refuse une copie qui dépasse seule le plafond', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        expect(
            await onglet.ecrireUneCopie(pageDe({ props: { volumineux: 'x'.repeat(PLAFOND_DES_COPIES_EN_OCTETS) } })),
        ).toBe('trop-grande')
        expect(cheminsRanges()).toEqual(['/tools'])
    })

    it('efface une copie de plus de sept jours, qui ne se lit déjà plus', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        instant += 7 * 24 * 60 * 60 * 1000

        expect(await onglet.lireUneCopie('/dashboard')).not.toBeNull()

        instant += 1

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()

        await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        expect(cheminsRanges()).toEqual(['/tools'])
    })
})

describe('les réponses partielles et les props différées', () => {
    it('ne versent que leurs props, sans toucher à auth, et gardent la date de chacune', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ deferredProps: { default: ['analyticalStats'] }, props: { recentPRs: [] } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.completerUneCopie(complete, ['recentPRs'])).toBe('sans-copie')
        expect(await onglet.ecrireUneCopie(complete)).toBe('ecrite')

        const ecriteA = instant

        instant += 60_000

        const partielle = {
            ...complete,
            props: {
                ...complete.props,
                auth: { user: { ...complete.props.auth.user, name: 'Autre nom' } },
                analyticalStats: { weeklyVolume: 1200 },
            },
        }

        expect(await onglet.completerUneCopie(partielle, ['analyticalStats', 'auth'])).toBe('ecrite')
        expect(await onglet.completerUneCopie(partielle, ['auth'])).toBe('sans-props')

        const lue = await onglet.lireUneCopie('/dashboard')

        expect(lue.page.props.analyticalStats).toEqual({ weeklyVolume: 1200 })
        expect(lue.page.props.auth.user.name).toBe('Camille Horsligne')
        expect(lue.datesDesProps).toMatchObject({
            auth: ecriteA,
            recentPRs: ecriteA,
            analyticalStats: ecriteA + 60_000,
        })
        expect(lue).toMatchObject({ copieDu: ecriteA, ecriteLe: ecriteA + 60_000 })

        instant += 60_000

        expect(await onglet.ecrireUneCopie(complete)).toBe('ecrite')

        const relue = await onglet.lireUneCopie('/dashboard')

        expect(relue.page.props.analyticalStats).toEqual({ weeklyVolume: 1200 })
        expect(relue.datesDesProps.analyticalStats).toBe(ecriteA + 60_000)
        expect(relue.copieDu).toBe(ecriteA + 120_000)
    })

    it('partie avant une copie plus récente, une réponse complète ne la remplace pas ; partie après, si', async () => {
        const onglet = ouvrirUnOnglet()
        const avecLesSeries = (series) =>
            pageDeLaSeance(5, { seanceEnCours: 5, props: { workout: { id: 5, ended_at: null, sets: series } } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const depart = instant

        instant += 1000
        expect(await onglet.ecrireUneCopie(avecLesSeries([3, 4]))).toBe('ecrite')
        instant += 1000
        expect(await onglet.ecrireUneCopie(avecLesSeries([3]), { pasApres: depart })).toBe('plus-recente')
        expect((await onglet.lireUneCopie('/workouts/5')).page.props.workout.sets).toEqual([3, 4])

        expect(await onglet.ecrireUneCopie(avecLesSeries([3, 4, 5]), { pasApres: instant })).toBe('ecrite')
        expect((await onglet.lireUneCopie('/workouts/5')).page.props.workout.sets).toEqual([3, 4, 5])
    })

    it('partie avant une prop plus récente, une réponse partielle ne la remplace pas, et verse les autres', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ deferredProps: { default: ['analyticalStats'] }, props: { recentPRs: [] } })
        const partielle = (valeur) => ({
            ...complete,
            props: { ...complete.props, analyticalStats: { weeklyVolume: valeur }, recentPRs: [valeur] },
        })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(complete)

        // Une prop que la copie n'a pas encore s'y verse, même d'une demande partie avant la copie.
        expect(await onglet.completerUneCopie(partielle(600), ['analyticalStats'], { pasApres: instant - 1000 })).toBe(
            'ecrite',
        )

        // Une demande part ; une minute plus tard, la page reçoit la prop différée, plus récente.
        const depart = instant

        instant += 60_000
        expect(await onglet.completerUneCopie(partielle(1500), ['analyticalStats'])).toBe('ecrite')

        // La réponse de la demande revient ensuite, rendue avant.
        instant += 60_000
        expect(await onglet.completerUneCopie(partielle(900), ['analyticalStats'], { pasApres: depart })).toBe(
            'plus-recente',
        )
        expect(
            await onglet.completerUneCopie(partielle(900), ['analyticalStats', 'recentPRs'], { pasApres: depart }),
        ).toBe('ecrite')

        const lue = await onglet.lireUneCopie('/dashboard')

        expect(lue.page.props.analyticalStats).toEqual({ weeklyVolume: 1500 })
        expect(lue.page.props.recentPRs).toEqual([900])
        expect(lue.datesDesProps.analyticalStats).toBe(depart + 60_000)
    })

    /*
     * L'instantané de la séance se décide quand tout est enregistré, puis
     * s'écrit au repos : une écriture acceptée entre les deux n'y est pas. La
     * séance servie le dit en comparant la note des écritures acceptées à la
     * date de sa prop (#2048, partie E) : datée de son écriture, l'instantané
     * aurait paru avoir ce qu'il n'a pas.
     */
    it('date une prop versée de l’instant où elle était vraie, jamais d’après son écriture', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ props: { recentPRs: [] } })
        const partielle = { ...complete, props: { ...complete.props, recentPRs: [1] } }

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(complete)

        const decide = instant + 1000

        instant += 3000
        expect(await onglet.completerUneCopie(partielle, ['recentPRs'], { valableAu: decide })).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).datesDesProps.recentPRs).toBe(decide)

        // Un instant à venir ne la date pas après son écriture.
        expect(await onglet.completerUneCopie(partielle, ['recentPRs'], { valableAu: instant + 60_000 })).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).datesDesProps.recentPRs).toBe(instant)
    })

    it('ne rouvrent pas un magasin fermé', async () => {
        const onglet = ouvrirUnOnglet()
        const page = pageDe({ props: { recentPRs: [] } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(page)
        await onglet.oublierLesCopies({ fermerLEtat: false })

        expect(await onglet.completerUneCopie(page, ['recentPRs'])).toBe('sans-copie')
        expect(etatRange().ouvert).toBe(false)
    })
})

describe('les props qu’aucune copie ne garde', () => {
    /** L'accueil tel que le serveur le rend : les objectifs en cours y sont. */
    const accueilAvecObjectifs = () =>
        pageDe({
            deferredProps: { default: ['analyticalStats'] },
            props: {
                activeGoals: [{ id: 3, title: 'Tour de taille à 80 cm', type: 'measurement', unit: 'cm' }],
                recentWorkouts: [{ name: 'Jambes du mardi' }],
            },
        })

    /**
     * Réécrit une copie rangée, chiffrée sous la même clé et les mêmes
     * données authentifiées : une copie qu'une version précédente aurait
     * rangée avec ce qu'elle ne garde plus.
     *
     * @param {string} cle la clé du témoin
     * @param {string} chemin
     * @param {(contenu: object) => void} transformer
     */
    const reecrireLaCopie = async (cle, chemin, transformer) => {
        const octets = Uint8Array.from(atob(`${cle.replace(/-/g, '+').replace(/_/g, '/')}=`), (lettre) =>
            lettre.charCodeAt(0),
        )
        const cleAes = await crypto.subtle.importKey('raw', octets, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
        const rangee = copiesRangees().get(chemin)
        const authentifiees = new TextEncoder().encode(`${etatRange().compte}|${chemin}|${VERSION_DU_CONTRAT}`)
        const contenu = JSON.parse(
            new TextDecoder().decode(
                await crypto.subtle.decrypt(
                    { name: 'AES-GCM', iv: rangee.iv, additionalData: authentifiees },
                    cleAes,
                    rangee.chiffre,
                ),
            ),
        )

        transformer(contenu)

        const iv = crypto.getRandomValues(new Uint8Array(12))

        rangee.iv = iv
        rangee.chiffre = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: authentifiees },
            cleAes,
            new TextEncoder().encode(JSON.stringify(contenu)),
        )
    }

    it('ne range pas les objectifs de l’accueil, même chiffrés', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(accueilAvecObjectifs())).toBe('ecrite')

        const lue = await onglet.lireUneCopie('/dashboard')

        expect(Object.keys(lue.page.props).sort()).toEqual(['auth', 'errors', 'recentWorkouts'])
        expect(Object.keys(lue.datesDesProps).sort()).toEqual(['auth', 'errors', 'recentWorkouts'])
        expect(lue.page.props.recentWorkouts).toEqual([{ name: 'Jambes du mardi' }])
        expect(JSON.stringify(lue)).not.toMatch(/Tour de taille|activeGoals/)
    })

    it('ne les verse pas d’une réponse partielle, qui garde le reste', async () => {
        const onglet = ouvrirUnOnglet()
        const accueil = accueilAvecObjectifs()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(accueil)

        const partielle = { ...accueil, props: { ...accueil.props, analyticalStats: { weeklyVolume: 1200 } } }

        expect(await onglet.completerUneCopie(partielle, ['activeGoals'])).toBe('sans-props')
        expect(await onglet.completerUneCopie(partielle, ['activeGoals', 'analyticalStats'])).toBe('ecrite')

        const lue = await onglet.lireUneCopie('/dashboard')

        expect(lue.page.props.analyticalStats).toEqual({ weeklyVolume: 1200 })
        expect(lue.page.props).not.toHaveProperty('activeGoals')
    })

    /** Progrès tel que le serveur le rend : la pesée, la variation, la masse grasse, et le groupe différé qui porte leurs historiques. */
    const progresAvecMesures = () =>
        pageDe({
            url: '/stats',
            component: 'Stats/Index',
            deferredProps: { default: ['deferredData'] },
            props: {
                latestWeight: '78.40',
                weightChange: -1.3,
                bodyFat: 17.8,
                exercises: [{ id: 4, name: 'Développé couché' }],
                selectedPeriod: '30j',
            },
        })

    it('ne range de Progrès ni la pesée, ni la variation, ni la masse grasse, ni leurs historiques, par aucune des deux écritures', async () => {
        const onglet = ouvrirUnOnglet()
        const progres = progresAvecMesures()
        const differee = {
            body: { weightHistory: [{ date: '2026-11-01', weight: 79.7 }], bodyFatHistory: [] },
            performance: {},
        }

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(progres)).toBe('ecrite')

        const partielle = { ...progres, props: { ...progres.props, deferredData: differee } }

        expect(await onglet.completerUneCopie(partielle, ['deferredData'])).toBe('sans-props')
        expect(await onglet.completerUneCopie(partielle, ['latestWeight', 'weightChange', 'bodyFat'])).toBe(
            'sans-props',
        )

        const lue = await onglet.lireUneCopie('/stats')

        expect(Object.keys(lue.page.props).sort()).toEqual(['auth', 'errors', 'exercises', 'selectedPeriod'])
        expect(Object.keys(lue.datesDesProps).sort()).toEqual(['auth', 'errors', 'exercises', 'selectedPeriod'])
        expect(JSON.stringify(lue.page.props)).not.toMatch(
            /78\.40|79\.7|17\.8|latestWeight|weightChange|bodyFat|weightHistory/,
        )
        expect(lue.page.props).not.toHaveProperty('deferredData')
    })

    it('ne les reprend jamais d’une copie qui les portait encore, ni comme props différées', async () => {
        const cle = cleAuHasard()
        const onglet = ouvrirUnOnglet()
        const accueil = pageDe({ deferredProps: { default: ['analyticalStats', 'activeGoals'] } })

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(accueil)
        await reecrireLaCopie(cle, '/dashboard', (contenu) => {
            contenu.page.props.activeGoals = [{ title: 'Tour de taille à 80 cm' }]
            contenu.page.props.analyticalStats = { weeklyVolume: 900 }
        })

        expect((await onglet.lireUneCopie('/dashboard')).page.props).toHaveProperty('activeGoals')

        instant += 60_000
        expect(await onglet.ecrireUneCopie(accueil)).toBe('ecrite')

        const recrite = await onglet.lireUneCopie('/dashboard')

        expect(recrite.page.props.analyticalStats).toEqual({ weeklyVolume: 900 })
        expect(recrite.page.props).not.toHaveProperty('activeGoals')

        await reecrireLaCopie(cle, '/dashboard', (contenu) => {
            contenu.page.props.activeGoals = [{ title: 'Tour de taille à 80 cm' }]
        })
        instant += 60_000

        expect(
            await onglet.completerUneCopie(
                { ...accueil, props: { ...accueil.props, analyticalStats: { weeklyVolume: 1200 } } },
                ['analyticalStats'],
            ),
        ).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).page.props).not.toHaveProperty('activeGoals')
    })
})

describe('le contrat', () => {
    it('d’une autre version fait oublier les copies, sans fermer la clé', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        etatRange().contrat = VERSION_DU_CONTRAT + 1

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false, empreintesFermees: [] })
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
    })

    it('d’une autre version, à l’écriture, vide le magasin et le rouvre sous la même clé', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        etatRange().contrat = VERSION_DU_CONTRAT - 1

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/dashboard'])
        expect(etatRange()).toMatchObject({ ouvert: true, contrat: VERSION_DU_CONTRAT, empreintesFermees: [] })
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
    })
})

describe('l’hygiène du chargement', () => {
    it('efface les copies de plus de sept jours, et garde celles de sept jours tout juste', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        instant += 1
        await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))

        instant += 7 * 24 * 60 * 60 * 1000

        expect(await onglet.entretenir()).toBe(1)
        expect(cheminsRanges()).toEqual(['/tools'])
        expect(etatRange()).toMatchObject({ ouvert: true, compte: '7' })

        instant += 1

        expect(await onglet.entretenir()).toBe(1)
        expect(cheminsRanges()).toEqual([])
    })

    it('vide et ferme un magasin d’un autre contrat, sans fermer sa clé', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))
        etatRange().contrat = VERSION_DU_CONTRAT + 1

        expect(await onglet.entretenir()).toBe(2)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false, contrat: VERSION_DU_CONTRAT, empreintesFermees: [] })

        // La session continue : la réponse complète suivante rouvre le magasin, sous ce contrat.
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
    })

    it('ne touche à rien de récent, ni à un magasin vide', async () => {
        const onglet = ouvrirUnOnglet()

        expect(await onglet.entretenir()).toBe(0)

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        expect(await onglet.entretenir()).toBe(0)
        expect(cheminsRanges()).toEqual(['/dashboard'])
    })
})

describe('le changement de titulaire de l’appareil', () => {
    it('oublie les copies d’un autre compte que le titulaire, et ferme leur clé', async () => {
        const onglet = ouvrirUnOnglet()
        const prevenus = vi.fn()

        onglet.surUnePurge(prevenus)
        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        const empreinte = etatRange().empreinte

        // Un invité, ou un autre compte, a reçu une page dans un onglet.
        localStorage.setItem(CLEF_DU_TITULAIRE_DE_L_APPAREIL, 'invite')

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(true)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false, compte: null, empreintesFermees: [empreinte] })
        expect(prevenus).toHaveBeenCalledTimes(1)
    })

    it('ne touche pas au magasin du titulaire, ni à un magasin fermé', async () => {
        const onglet = ouvrirUnOnglet()

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(false)

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(false)
        expect(cheminsRanges()).toEqual(['/dashboard'])

        await onglet.oublierLesCopies()
        poserLeTitulaire(8)

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(false)
    })

    /*
     * L'onglet qui reçoit la page du compte suivant ouvre le magasin pour
     * lui ; un autre onglet apprend le changement après coup, par l'évènement
     * `storage`. Fermer alors la clé de l'état fermerait celle du compte
     * suivant, privé de copies jusqu'au terme de sa session.
     */
    it('appris après coup par un autre onglet, ne ferme pas la clé du compte suivant', async () => {
        const premier = ouvrirUnOnglet()
        const second = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await premier.ecrireUneCopie(pageDe())

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(8)
        expect(await premier.oublierLesCopiesDUnAutreTitulaire()).toBe(true)
        expect(await premier.ecrireUneCopie(pageDe({ compte: 8 }))).toBe('ecrite')

        expect(await second.oublierLesCopiesDUnAutreTitulaire()).toBe(false)
        expect(etatRange()).toMatchObject({ ouvert: true, compte: '8' })
        expect((await second.lireUneCopie('/dashboard')).page.props.auth.user.id).toBe(8)
    })

    it('sans crypto.subtle, n’ouvre même pas la base', async () => {
        const onglet = ouvrirUnOnglet({ subtle: null })

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(false)
        expect(await onglet.entretenir()).toBe(0)
        expect(fabrique.ouvertures()).toBe(0)
    })
})

describe('la note des écritures de séance acceptées', () => {
    it('s’efface avec les copies, aussitôt, avant même la transaction', async () => {
        const onglet = ouvrirUnOnglet()

        noterUneEcritureAcceptee({ compte: 7, seance: 5, instant })
        const oubli = onglet.oublierLesCopies()

        expect(localStorage.getItem(CLEF_DES_ECRITURES_ACCEPTEES)).toBeNull()
        await oubli
    })

    it('s’efface quand l’appareil change de titulaire, sauf celle du titulaire', async () => {
        const onglet = ouvrirUnOnglet()

        noterUneEcritureAcceptee({ compte: 7, seance: 5, instant })
        poserLeTitulaire(7)
        await onglet.oublierLesCopiesDUnAutreTitulaire()

        expect(localStorage.getItem(CLEF_DES_ECRITURES_ACCEPTEES)).not.toBeNull()

        poserLeTitulaire(8)
        await onglet.oublierLesCopiesDUnAutreTitulaire()

        expect(localStorage.getItem(CLEF_DES_ECRITURES_ACCEPTEES)).toBeNull()

        noterUneEcritureAcceptee({ compte: 7, seance: 5, instant })
        localStorage.setItem(CLEF_DU_TITULAIRE_DE_L_APPAREIL, 'invite')
        await ouvrirUnOnglet({ subtle: null }).oublierLesCopiesDUnAutreTitulaire()

        expect(localStorage.getItem(CLEF_DES_ECRITURES_ACCEPTEES)).toBeNull()
    })
})

describe('l’inventaire', () => {
    it('dit, sans rien déchiffrer, le chemin, le composant et les dates de chaque copie du compte', async () => {
        const onglet = ouvrirUnOnglet()
        const ouverture = instant

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        instant += 60_000
        await onglet.ecrireUneCopie(pageDeLaSeance(5, { seanceEnCours: 5 }))
        const dechiffrement = vi.spyOn(crypto.subtle, 'decrypt')

        const inventaire = await onglet.inventaire(pageDe())

        expect(inventaire).toMatchObject({ possible: true, raison: null, dernierRejeu: null })
        expect(inventaire.empreinte).toBe(etatRange().empreinte)
        expect(inventaire.copies.sort((a, b) => (a.chemin < b.chemin ? -1 : 1))).toEqual([
            { chemin: '/dashboard', composant: 'Dashboard', copieDu: ouverture, ecriteLe: ouverture },
            { chemin: '/workouts/5', composant: 'Workouts/Show', copieDu: instant, ecriteLe: instant },
        ])
        expect(dechiffrement).not.toHaveBeenCalled()
    })

    it('ne montre aucune copie d’une autre clé ou d’un autre compte, mais permet de les refaire', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        // Une session plus récente : sa clé n'a encore rien ouvert.
        poserLeTemoin(cleAuHasard())

        expect(await onglet.inventaire(pageDe())).toMatchObject({ possible: true, copies: [], dernierRejeu: null })
    })

    it('n’est pas possible sans compte, sans clé, pour un autre titulaire, sous une clé fermée ou sans chiffrement', async () => {
        const onglet = ouvrirUnOnglet()
        const raison = async (page = pageDe(), magasin = onglet) => (await magasin.inventaire(page)).raison

        expect(await raison()).toBe('sans-cle')

        poserLeTemoin(cleAuHasard())
        expect(await raison()).toBe('autre-titulaire')

        poserLeTitulaire(7)
        expect(await raison({ ...pageDe(), props: { auth: { user: null } } })).toBe('sans-compte')
        expect(await raison()).toBeNull()

        await onglet.ecrireUneCopie(pageDe())
        await onglet.oublierLesCopies({ fermerLeTemoin: true })
        expect(await raison()).toBe('cle-fermee')
        expect(await raison(pageDe(), ouvrirUnOnglet({ subtle: null }))).toBe('indisponible')
        expect(await raison(pageDe(), ouvrirUnOnglet({ ouvrirLaBase: () => Promise.reject(new Error('refus')) }))).toBe(
            'indisponible',
        )
    })
})

describe('le dernier rejeu', () => {
    it('se note dans un état ouvert, ne recule pas, et part avec la purge', async () => {
        const onglet = ouvrirUnOnglet()

        expect(await onglet.noterUnRejeu()).toBe(false)

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        instant += 1000

        expect(await onglet.noterUnRejeu()).toBe(true)
        expect(etatRange().dernierRejeu).toBe(instant)
        expect((await onglet.inventaire(pageDe())).dernierRejeu).toBe(instant)

        const note = instant
        instant -= 500
        await onglet.noterUnRejeu()
        expect(etatRange().dernierRejeu).toBe(note)

        await onglet.oublierLesCopies()
        expect(etatRange().dernierRejeu).toBeNull()
        expect(await onglet.noterUnRejeu()).toBe(false)
        expect(await ouvrirUnOnglet({ subtle: null }).noterUnRejeu()).toBe(false)
    })
})

describe('les séances qui ne sont plus en cours', () => {
    /** La copie de la séance `identifiant`, en cours ou close. */
    const ecrireLaSeance = (onglet, identifiant, { close = false, seanceEnCours = identifiant } = {}) =>
        onglet.ecrireUneCopie(
            pageDeLaSeance(identifiant, {
                seanceEnCours,
                props: { workout: { id: identifiant, ended_at: close ? '2026-10-12T17:00:00Z' : null } },
            }),
        )

    it('retire celles qui montrent leur séance en cours, sauf la séance en cours', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        // Trois séances à côté de celle en cours, la dernière écrite : le plafond les garde toutes.
        for (const [identifiant, options] of [
            [3, { close: true, seanceEnCours: null }],
            [4, {}],
            [5, {}],
            [6, {}],
        ]) {
            instant += 1000
            await ecrireLaSeance(onglet, identifiant, options)
        }

        expect(cheminsRanges()).toEqual(['/dashboard', '/workouts/3', '/workouts/4', '/workouts/5', '/workouts/6'])

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours('/workouts/6')).toEqual([
            '/workouts/4',
            '/workouts/5',
        ])
        expect(cheminsRanges()).toEqual(['/dashboard', '/workouts/3', '/workouts/6'])

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null)).toEqual(['/workouts/6'])
        expect(cheminsRanges()).toEqual(['/dashboard', '/workouts/3'])
    })

    it('ne retire rien après une purge décidée depuis, ni une copie réécrite entre la lecture et le retrait', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await ecrireLaSeance(onglet, 5)

        const generation = onglet.generationCourante()
        await ouvrirUnOnglet().oublierLesCopies({ fermerLEtat: false })
        await ecrireLaSeance(onglet, 5)

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null, { generation })).toBe('perimee')
        expect(cheminsRanges()).toEqual(['/workouts/5'])

        // Le déchiffrement retenu : une réponse récrit la copie pendant ce temps.
        let liberer
        const retenu = new Promise((resoudre) => {
            liberer = resoudre
        })
        const lent = ouvrirUnOnglet({
            subtle: {
                digest: (...arguments_) => crypto.subtle.digest(...arguments_),
                importKey: (...arguments_) => crypto.subtle.importKey(...arguments_),
                encrypt: (...arguments_) => crypto.subtle.encrypt(...arguments_),
                decrypt: async (...arguments_) => {
                    await retenu

                    return crypto.subtle.decrypt(...arguments_)
                },
            },
        })
        const retrait = lent.retirerLesSeancesQuiNeSontPlusEnCours(null)

        instant += 1000
        await ecrireLaSeance(onglet, 5)
        liberer()

        expect(await retrait).toEqual([])
        expect(cheminsRanges()).toEqual(['/workouts/5'])
    })

    it('ne fait rien sans état ouvert, sans la clé de l’état, ni sans chiffrement', async () => {
        const onglet = ouvrirUnOnglet()

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null)).toBe('etat-ferme')

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await ecrireLaSeance(onglet, 5)
        poserLeTemoin(cleAuHasard())

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null)).toBe('sans-cle')
        expect(cheminsRanges()).toEqual(['/workouts/5'])
        expect(await ouvrirUnOnglet({ subtle: null }).retirerLesSeancesQuiNeSontPlusEnCours(null)).toBe('indisponible')
        expect(
            await ouvrirUnOnglet({
                ouvrirLaBase: () => Promise.reject(new Error('refus')),
            }).retirerLesSeancesQuiNeSontPlusEnCours(null),
        ).toBe('erreur')
    })
})

describe('sans les moyens du chiffrement ou de la base', () => {
    it('sans crypto.subtle, rien ne s’écrit ni ne se lit, sans erreur', async () => {
        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        vi.stubGlobal('crypto', { getRandomValues: (octets) => octets })

        const onglet = ouvrirUnOnglet()

        await expect(onglet.ecrireUneCopie(pageDe())).resolves.toBe('indisponible')
        await expect(onglet.completerUneCopie(pageDe(), ['errors'])).resolves.toBe('indisponible')
        await expect(onglet.lireUneCopie('/dashboard')).resolves.toBeNull()
        await expect(onglet.oublierLesCopies({ fermerLeTemoin: true })).resolves.toBe(true)
        expect(copiesRangees().size).toBe(0)
    })

    it('sans IndexedDB, comme sous jsdom, rien ne s’écrit ni ne se lit, sans erreur', async () => {
        const magasin = magasinDesCopies()

        expect(magasinDesCopies()).toBe(magasin)
        expect(globalThis.indexedDB).toBeUndefined()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        await expect(magasin.ecrireUneCopie(pageDe())).resolves.toBe('indisponible')
        await expect(magasin.lireUneCopie('/dashboard')).resolves.toBeNull()
        await expect(magasin.oublierLesCopies()).resolves.toBe(false)
        await magasin.fermer()
    })

    /*
     * La déconnexion et la suppression du compte oublient les copies avant
     * leur envoi : un magasin qui ne pourrait pas même se créer ne doit pas
     * les empêcher de partir.
     */
    it('la page oublie sans jamais lever, même quand son magasin ne peut pas se créer', async () => {
        vi.resetModules()
        vi.stubGlobal(
            'TextEncoder',
            class {
                constructor() {
                    throw new Error('Un navigateur qui refuse')
                }
            },
        )
        const { oublierLesCopies, oublierLesCopiesAvantUnEnvoi, oublierLesCopiesDUnAutreTitulaire } =
            await import('@/Utils/copiesHorsLigne')

        expect(() => oublierLesCopies({ fermerLeTemoin: true })).not.toThrow()
        await expect(oublierLesCopies({ fermerLeTemoin: true })).resolves.toBe(false)
        await expect(oublierLesCopiesDUnAutreTitulaire()).resolves.toBe(false)
        expect(() => oublierLesCopiesAvantUnEnvoi()).not.toThrow()

        const avantUnEnvoi = oublierLesCopiesAvantUnEnvoi()

        await expect(avantUnEnvoi.empreinte).resolves.toBeNull()
        await expect(avantUnEnvoi.fini).resolves.toBe(false)
        await expect(avantUnEnvoi.rouvrir('7')).resolves.toBe(false)
    })

    it('quand le cookie ou le stockage sont refusés, rien ne s’écrit, sans erreur', async () => {
        const refuse = () => {
            throw new DOMException('Refusé', 'SecurityError')
        }
        const sansCookie = ouvrirUnOnglet({
            fenetre: {
                document: {
                    get cookie() {
                        return refuse()
                    },
                },
                localStorage,
            },
        })
        const sansStockage = ouvrirUnOnglet({
            fenetre: {
                document,
                get localStorage() {
                    return refuse()
                },
            },
        })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await sansCookie.ecrireUneCopie(pageDe())).toBe('sans-cle')
        expect(await sansStockage.ecrireUneCopie(pageDe())).toBe('autre-titulaire')
        await expect(sansStockage.oublierLesCopies()).resolves.toBe(true)
    })

    it('une page qui ne se lit pas en JSON ne fait rien écrire', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe({ props: { compteur: 10n } }))).toBe('erreur')
        expect(copiesRangees().size).toBe(0)
    })

    it('quand IndexedDB refuse de s’ouvrir, rien ne s’écrit, et l’ouverture se retente', async () => {
        let refus = 0
        const onglet = ouvrirUnOnglet({
            ouvrirLaBase: () => {
                refus += 1

                return ouvrirLaBaseDuNavigateur({
                    open: () => {
                        throw new DOMException('Refusé', 'SecurityError')
                    },
                })
            },
        })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('indisponible')
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('indisponible')
        expect(refus).toBe(2)
    })
})

describe('une connexion que le navigateur ferme de lui-même', () => {
    it('s’oublie à son évènement close : l’écriture suivante et l’oubli rouvrent la base, et aboutissent', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
        expect(fabrique.ouvertures()).toBe(1)

        fabrique.perdreLesConnexions()

        expect(await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))).toBe('ecrite')
        expect(fabrique.ouvertures()).toBe(2)
        // Aucune transaction n'est demandée à la connexion fermée : elle s'est oubliée dès `close`.
        expect(fabrique.connexions()[0].transactionsRefusees).toBe(0)
        expect(cheminsRanges()).toEqual(['/dashboard', '/tools'])

        expect(await onglet.oublierLesCopies({ fermerLeTemoin: true })).toBe(true)
        expect(copiesRangees().size).toBe(0)
    })

    it('perdue sans évènement, se rouvre une fois quand sa transaction est refusée, et l’oubli ferme encore la clé', async () => {
        const onglet = ouvrirUnOnglet()
        const cle = cleAuHasard()

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')

        fabrique.perdreLesConnexions({ muette: true })

        expect(await onglet.oublierLesCopies({ fermerLeTemoin: true })).toBe(true)
        expect(fabrique.ouvertures()).toBe(2)
        expect(fabrique.connexions()[0].transactionsRefusees).toBe(1)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false })
        expect(etatRange().empreintesFermees).toHaveLength(1)

        // La clé fermée ne fait plus rien écrire, même après une autre perte.
        fabrique.perdreLesConnexions({ muette: true })

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('cle-fermee')
        expect(fabrique.ouvertures()).toBe(3)
    })

    it('ne fait pas oublier, par un close tardif, la connexion qui l’a déjà remplacée', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())
        fabrique.perdreLesConnexions({ muette: true })
        await onglet.ecrireUneCopie(pageDe())
        expect(fabrique.ouvertures()).toBe(2)

        // L'évènement de la première connexion arrive après la réouverture.
        const [premiere] = fabrique.connexions()

        premiere.onclose?.({ type: 'close', target: premiere })

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
        expect(fabrique.ouvertures()).toBe(2)
    })

    it('rend sa lecture et son inventaire après une perte, sans rien ouvrir de plus que la base', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        fabrique.perdreLesConnexions({ muette: true })
        expect((await onglet.inventaire(pageDe())).copies.map((copie) => copie.chemin)).toEqual(['/dashboard'])

        fabrique.perdreLesConnexions({ muette: true })
        expect((await onglet.lireUneCopie('/dashboard')).page.component).toBe('Dashboard')

        fabrique.perdreLesConnexions()
        expect(await onglet.noterUnRejeu()).toBe(true)
        expect(fabrique.ouvertures()).toBe(4)
    })
})

/** Les 32 octets d'une clé écrite en base64url. */
const octetsDeLaCle = (cle) =>
    Uint8Array.from(atob(`${cle.replace(/-/g, '+').replace(/_/g, '/')}=`), (lettre) => lettre.charCodeAt(0))

/**
 * Remplace le contenu chiffré d'une copie rangée par un autre, rechiffré à la
 * main sous la clé et les données authentifiées qu'il faut : ce que la copie
 * d'une autre forme donnerait à lire.
 *
 * @param {string} cle
 * @param {string} chemin
 * @param {object} contenu
 */
const remplacerLeContenu = async (cle, chemin, contenu, compte = '7') => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const chiffre = await crypto.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv,
            additionalData: new TextEncoder().encode(`${compte}|${chemin}|${VERSION_DU_CONTRAT}`),
        },
        await crypto.subtle.importKey('raw', octetsDeLaCle(cle), { name: 'AES-GCM' }, false, ['encrypt']),
        new TextEncoder().encode(JSON.stringify(contenu)),
    )

    Object.assign(copiesRangees().get(chemin), { iv, chiffre })
}

/** Un `subtle` qui refuse l'empreinte de la clé, et fait le reste pour de vrai. */
const subtleSansEmpreinte = () => ({
    digest: () => Promise.reject(new Error('Empreinte refusée')),
    importKey: (...arguments_) => crypto.subtle.importKey(...arguments_),
    encrypt: (...arguments_) => crypto.subtle.encrypt(...arguments_),
    decrypt: (...arguments_) => crypto.subtle.decrypt(...arguments_),
})

/** Une base dont chaque transaction est refusée pour une autre raison qu'une connexion fermée. */
const baseSansMagasin = () => ({
    transaction: () => {
        throw new DOMException('Le magasin n’existe pas', 'NotFoundError')
    },
    close: () => {},
})

describe('une requête que le navigateur fait échouer', () => {
    const quota = () => new DOMException('Plus de place', 'QuotaExceededError')

    it('ne fait rien lire quand la lecture d’un magasin échoue, et laisse les copies où elles sont', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        fabrique.declarerUnePanne((magasin, methode) =>
            magasin === MAGASIN_DES_PAGES && methode === 'get' ? quota() : null,
        )

        expect(await onglet.lireUneCopie('/dashboard')).toBeNull()
        expect(cheminsRanges()).toEqual(['/dashboard'])

        fabrique.declarerUnePanne(null)

        expect((await onglet.lireUneCopie('/dashboard')).page.component).toBe('Dashboard')
    })

    it('rend la lecture du démarrage indisponible quand elle échoue', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        fabrique.declarerUnePanne((magasin, methode) =>
            magasin === MAGASIN_DES_PAGES && methode === 'getAll' ? quota() : null,
        )

        expect(await onglet.lireAuDemarrage('/dashboard')).toEqual({ refus: 'indisponible' })
        expect(cheminsRanges()).toEqual(['/dashboard'])
    })

    it('ne vide rien quand la transaction de l’oubli échoue, et le dit', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        fabrique.declarerUnePanne((magasin, methode) =>
            magasin === MAGASIN_DE_L_ETAT && methode === 'get' ? quota() : null,
        )

        expect(await onglet.oublierLesCopies()).toBe(false)
        expect(cheminsRanges()).toEqual(['/dashboard'])
        expect(etatRange()).toMatchObject({ ouvert: true })
    })

    it('n’écrit rien, ni l’état qu’elle ouvrait, quand l’écriture de la copie est annulée en route', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        fabrique.declarerUnePanne((magasin, methode, mode) =>
            magasin === MAGASIN_DES_PAGES && methode === 'getAll' && mode === 'readwrite' ? quota() : null,
        )

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('erreur')
        expect(cheminsRanges()).toEqual([])
        expect(etatRange()).toBeUndefined()

        fabrique.declarerUnePanne(null)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('ecrite')
    })
})

describe('l’ouverture de la base', () => {
    it('rejette quand la base est plus récente que ce que le navigateur sait ouvrir', async () => {
        fabrique.bases.set(NOM_DE_LA_BASE, { version: 9, magasins: new Map(), file: Promise.resolve() })

        await expect(ouvrirLaBaseDuNavigateur(fabrique)).rejects.toMatchObject({ name: 'VersionError' })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await ouvrirUnOnglet().ecrireUneCopie(pageDe())).toBe('indisponible')
    })

    it('rejette quand un autre onglet la tient ouverte sous une version plus ancienne', async () => {
        const demande = {}
        const ouverture = ouvrirLaBaseDuNavigateur({ open: () => demande })

        demande.onblocked()

        await expect(ouverture).rejects.toThrow('IndexedDB bloqué par un autre onglet')
    })

    it('ne recrée pas un magasin déjà là quand elle se met à niveau, et crée celui qui manque', async () => {
        fabrique.bases.set(NOM_DE_LA_BASE, {
            version: 0,
            file: Promise.resolve(),
            magasins: new Map([
                [
                    MAGASIN_DES_PAGES,
                    { cheminDeLaCle: 'chemin', enregistrements: new Map([['/dashboard', { chemin: '/dashboard' }]]) },
                ],
            ]),
        })

        const base = await ouvrirLaBaseDuNavigateur(fabrique)

        expect(base.objectStoreNames.contains(MAGASIN_DE_L_ETAT)).toBe(true)
        expect(copiesRangees().get('/dashboard')).toEqual({ chemin: '/dashboard' })

        fabrique.bases.set(NOM_DE_LA_BASE, {
            version: 0,
            file: Promise.resolve(),
            magasins: new Map([
                [MAGASIN_DE_L_ETAT, { cheminDeLaCle: null, enregistrements: new Map([['etat', { ouvert: false }]]) }],
            ]),
        })

        const autre = await ouvrirLaBaseDuNavigateur(fabrique)

        expect(autre.objectStoreNames.contains(MAGASIN_DES_PAGES)).toBe(true)
        expect(etatRange()).toEqual({ ouvert: false })
    })

    it('s’oublie quand un autre onglet demande une version nouvelle, et se rouvre à la demande suivante', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const [premiere] = fabrique.connexions()

        premiere.onversionchange()

        expect(premiere.fermee).toBe(true)
        expect(await onglet.ecrireUneCopie(pageDe({ url: '/tools', component: 'Tools/Index' }))).toBe('ecrite')
        expect(fabrique.ouvertures()).toBe(2)
        expect(premiere.transactionsRefusees).toBe(0)
    })

    it('renonce sans lever quand le navigateur refuse chaque transaction pour une autre raison', async () => {
        let ouvertures = 0
        const onglet = ouvrirUnOnglet({
            ouvrirLaBase: () => {
                ouvertures += 1

                return Promise.resolve(baseSansMagasin())
            },
        })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe())).toBe('erreur')
        expect(await onglet.oublierLesCopies()).toBe(false)
        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(false)
        expect(await onglet.entretenir()).toBe(0)
        expect(await onglet.noterUnRejeu()).toBe(false)
        expect(await onglet.rouvrirLaCle({ empreinte: onglet.empreinteDuTemoin(), compte: '7', generation: 0 })).toBe(
            false,
        )
        // Seule une connexion fermée se redemande : ici, la base reste celle de la première ouverture.
        expect(ouvertures).toBe(1)
    })

    it('se ferme pendant une ouverture qui échoue, sans rien laisser en suspens', async () => {
        const onglet = ouvrirUnOnglet({ ouvrirLaBase: () => Promise.reject(new Error('Ouverture refusée')) })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        const ecriture = onglet.ecrireUneCopie(pageDe())

        await onglet.fermer()

        expect(await ecriture).toBe('indisponible')
    })
})

describe('une fenêtre qui manque de ce que le magasin lit', () => {
    it('annonce une purge par le stockage quand BroadcastChannel refuse de se créer', async () => {
        const ecritures = vi.spyOn(Storage.prototype, 'setItem')
        const onglet = ouvrirUnOnglet({
            fenetre: {
                ...fenetreSansCanal(),
                BroadcastChannel: class {
                    constructor() {
                        throw new Error('Canal refusé')
                    }
                },
            },
        })

        await onglet.oublierLesCopies()

        expect(ecritures).toHaveBeenCalledWith(CLEF_DE_L_ANNONCE, expect.any(String))
    })

    it('ne trouve ni témoin sans document, ni titulaire sans stockage', async () => {
        const sansDocument = ouvrirUnOnglet({ fenetre: { localStorage } })
        const sansStockage = ouvrirUnOnglet({ fenetre: { document } })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await sansDocument.ecrireUneCopie(pageDe())).toBe('sans-cle')
        expect(await sansStockage.ecrireUneCopie(pageDe())).toBe('autre-titulaire')
        expect(await sansStockage.oublierLesCopies()).toBe(true)
    })

    it('lit le compte d’une page qu’elle reçoit en texte, et refuse celui qui est vide', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        expect(await onglet.ecrireUneCopie(pageDe({ compte: '7' }))).toBe('ecrite')
        expect(etatRange().compte).toBe('7')
        expect(await onglet.ecrireUneCopie(pageDe({ compte: '' }))).toBe('sans-compte')
    })
})

describe('des copies rangées sous une autre forme que celle qu’elles ont aujourd’hui', () => {
    /** Écrit la page d'un compte, et rend la clé du témoin. */
    const ecrireAvecUneCle = async (onglet, page = pageDe()) => {
        const cle = cleAuHasard()

        poserLeTemoin(cle)
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(page)

        return cle
    }

    it('compte pour rien le volume d’une copie sans octets, et ne la retire pas pour autant', async () => {
        const onglet = ouvrirUnOnglet()

        await ecrireAvecUneCle(onglet)
        copiesRangees().set('/tools', {
            chemin: '/tools',
            composant: 'Tools/Index',
            copieDu: instant,
            ecriteLe: instant,
            empreinte: etatRange().empreinte,
        })

        expect(await onglet.ecrireUneCopie(pageDe({ url: '/exercises', component: 'Exercises/Index' }))).toBe('ecrite')
        expect(cheminsRanges()).toEqual(['/dashboard', '/exercises', '/tools'])
    })

    it('départage des séances écrites au même instant par leur chemin, quel que soit l’ordre où le moteur compare', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        for (const identifiant of [1, 2, 3]) {
            expect(await onglet.ecrireUneCopie(pageDeLaSeance(identifiant, { seanceEnCours: 9 }))).toBe('ecrite')
        }

        // L'ordre des comparaisons est celui du moteur : ici, l'élément déjà classé est comparé au suivant.
        const triParLaGauche = vi.spyOn(Array.prototype, 'sort').mockImplementation(function (comparer) {
            for (let rang = 1; rang < this.length; rang += 1) {
                const element = this[rang]
                let place = rang - 1

                while (place >= 0 && comparer(this[place], element) > 0) {
                    this[place + 1] = this[place]
                    place -= 1
                }

                this[place + 1] = element
            }

            return this
        })

        try {
            expect(await onglet.ecrireUneCopie(pageDeLaSeance(4, { seanceEnCours: 9 }))).toBe('ecrite')
        } finally {
            triParLaGauche.mockRestore()
        }

        expect(cheminsRanges()).toEqual(['/workouts/2', '/workouts/3', '/workouts/4'])
    })

    it('écrit de nouveau quand la copie d’avant ne se déchiffre plus, sans rien en reprendre', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ deferredProps: { default: ['recentPRs'] }, props: { recentPRs: [1] } })

        await ecrireAvecUneCle(onglet, complete)
        copiesRangees().get('/dashboard').chiffre = new Uint8Array(40).buffer

        const { recentPRs: _recues, ...autresProps } = complete.props
        const sansLaProp = { ...complete, props: autresProps }

        expect(await onglet.ecrireUneCopie(sansLaProp)).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).page.props).not.toHaveProperty('recentPRs')
    })

    it('n’a rien à reprendre d’une copie d’avant sans props ni dates, et écrit quand même', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ deferredProps: { default: ['recentPRs'] }, props: { recentPRs: [1] } })
        const cle = await ecrireAvecUneCle(onglet, complete)

        await remplacerLeContenu(cle, '/dashboard', { page: { component: 'Dashboard' } })

        const { recentPRs: _recues, ...autresProps } = complete.props
        const sansLaProp = { ...complete, props: autresProps }

        expect(await onglet.ecrireUneCopie(sansLaProp)).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).page.props).not.toHaveProperty('recentPRs')
    })

    it('date une prop de la copie qui n’a pas de date au jour où la copie est datée', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ props: { recentPRs: ['ancien'] } })
        const cle = await ecrireAvecUneCle(onglet, complete)
        const depart = instant

        await remplacerLeContenu(cle, '/dashboard', { page: { ...complete, flash: {} }, ziggy: null })
        instant += 60_000

        const partielle = { ...complete, props: { ...complete.props, recentPRs: ['nouveau'] } }

        expect(await onglet.completerUneCopie(partielle, ['recentPRs'], { pasApres: depart - 1 })).toBe('plus-recente')
        expect(await onglet.completerUneCopie(partielle, ['recentPRs'], { pasApres: depart })).toBe('ecrite')
        expect((await onglet.lireUneCopie('/dashboard')).page.props.recentPRs).toEqual(['nouveau'])
    })

    it('lit sans dates une copie qui n’en a pas, à l’adresse comme au démarrage', async () => {
        const onglet = ouvrirUnOnglet()
        const cle = await ecrireAvecUneCle(onglet)

        await remplacerLeContenu(cle, '/dashboard', { page: { ...pageDe(), flash: {} } })

        expect((await onglet.lireUneCopie('/dashboard')).datesDesProps).toEqual({})

        const auDemarrage = await onglet.lireAuDemarrage('/dashboard')

        expect(auDemarrage.copie.datesDesProps).toEqual({})
        expect(auDemarrage.plusRecente.datesDesProps).toEqual({})
    })

    it('purge un état sans la liste de ses clés fermées, et la refait', async () => {
        const onglet = ouvrirUnOnglet()

        await ecrireAvecUneCle(onglet)
        delete etatRange().empreintesFermees
        poserLeTitulaire(8)

        expect(await onglet.oublierLesCopiesDUnAutreTitulaire()).toBe(true)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false })
        expect(etatRange().empreintesFermees).toHaveLength(1)
    })

    it('vide un autre contrat sans la liste de ses clés fermées, et la refait vide', async () => {
        const onglet = ouvrirUnOnglet()

        await ecrireAvecUneCle(onglet)
        etatRange().contrat = 'un-contrat-d-avant'
        delete etatRange().empreintesFermees

        expect(await onglet.entretenir()).toBe(1)
        expect(copiesRangees().size).toBe(0)
        expect(etatRange()).toMatchObject({ ouvert: false, contrat: VERSION_DU_CONTRAT, empreintesFermees: [] })
    })

    it('refuse de verser une réponse partielle trop grande pour le plafond, sans toucher à la copie', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ props: { recentPRs: [] } })

        await ecrireAvecUneCle(onglet, complete)

        const trop = {
            ...complete,
            props: { ...complete.props, recentPRs: ['x'.repeat(PLAFOND_DES_COPIES_EN_OCTETS)] },
        }

        expect(await onglet.completerUneCopie(trop, ['recentPRs'])).toBe('trop-grande')
        expect((await onglet.lireUneCopie('/dashboard')).page.props.recentPRs).toEqual([])
    })

    it('ne verse rien d’une réponse partielle qui ne se lit pas en JSON', async () => {
        const onglet = ouvrirUnOnglet()
        const complete = pageDe({ props: { recentPRs: [] } })

        await ecrireAvecUneCle(onglet, complete)

        const illisible = { ...complete, props: { ...complete.props, recentPRs: 10n } }

        expect(await onglet.completerUneCopie(illisible, ['recentPRs'])).toBe('erreur')
        expect((await onglet.lireUneCopie('/dashboard')).page.props.recentPRs).toEqual([])
    })

    it('ne retire pas une séance dont la copie ne se déchiffre plus, et retire les autres', async () => {
        const onglet = ouvrirUnOnglet()
        const seance = (identifiant) =>
            onglet.ecrireUneCopie(
                pageDeLaSeance(identifiant, {
                    seanceEnCours: identifiant,
                    props: { workout: { id: identifiant, ended_at: null } },
                }),
            )

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await seance(4)
        await seance(5)
        copiesRangees().get('/workouts/4').chiffre = new Uint8Array(40).buffer

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null)).toEqual(['/workouts/5'])
        expect(cheminsRanges()).toEqual(['/workouts/4'])
    })

    it('ne retire rien quand toutes les séances gardées sont closes ou en cours', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(
            pageDeLaSeance(5, {
                seanceEnCours: null,
                props: { workout: { id: 5, ended_at: new Date(instant - 3_600_000).toISOString() } },
            }),
        )

        expect(await onglet.retirerLesSeancesQuiNeSontPlusEnCours(null)).toEqual([])
        expect(cheminsRanges()).toEqual(['/workouts/5'])
    })
})

describe('un calcul d’empreinte ou une clé fermée que le navigateur refuse', () => {
    it('ne rend aucune empreinte, et rend la lecture du démarrage indisponible', async () => {
        const onglet = ouvrirUnOnglet()
        const sansEmpreinte = ouvrirUnOnglet({ subtle: subtleSansEmpreinte() })

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        expect(await sansEmpreinte.empreinteDuTemoin()).toBeNull()
        expect(await sansEmpreinte.lireAuDemarrage('/dashboard')).toEqual({ refus: 'indisponible' })
        expect(cheminsRanges()).toEqual(['/dashboard'])
    })

    it('ne rouvre pas la clé dont l’empreinte relevée avant l’envoi n’a pas pu l’être', async () => {
        const onglet = ouvrirUnOnglet()

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)
        await onglet.ecrireUneCopie(pageDe())

        const generation = onglet.generationCourante()

        expect(
            await onglet.rouvrirLaCle({
                empreinte: Promise.reject(new Error('Empreinte refusée')),
                compte: '7',
                generation,
            }),
        ).toBe(false)
    })
})

describe('l’oubli avant un envoi quand le stockage de l’appareil se refuse', () => {
    it('rend sa fin fausse et ne rouvre rien, sans rejeter', async () => {
        const descripteur = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

        poserLeTemoin(cleAuHasard())
        poserLeTitulaire(7)

        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            get: () => {
                throw new DOMException('Refusé', 'SecurityError')
            },
        })

        try {
            const avantUnEnvoi = oublierLesCopiesAvantUnEnvoi()

            await expect(avantUnEnvoi.fini).resolves.toBe(false)
            await expect(avantUnEnvoi.rouvrir('7')).resolves.toBe(false)
        } finally {
            Object.defineProperty(globalThis, 'localStorage', descripteur)
            await magasinDesCopies().fermer()
        }
    })
})

describe('la base en mémoire des tests', () => {
    it('garde l’erreur d’une transaction annulée par le script nulle, comme un navigateur', async () => {
        const base = await ouvrirLaBaseDuNavigateur(fabrique)
        const transaction = base.transaction([MAGASIN_DES_PAGES], 'readwrite')

        transaction.objectStore(MAGASIN_DES_PAGES).put({ chemin: '/dashboard' }).onsuccess = () => transaction.abort()

        await new Promise((resoudre) => {
            transaction.onabort = resoudre
        })

        expect(transaction.error).toBeNull()
    })

    it('fait remonter l’échec d’une requête à sa transaction avant qu’elle ne s’annule, et la déclare en erreur', async () => {
        const quota = new DOMException('Plus de place', 'QuotaExceededError')
        const base = await ouvrirLaBaseDuNavigateur(fabrique)

        fabrique.declarerUnePanne((magasin, methode, mode) =>
            magasin === MAGASIN_DES_PAGES && methode === 'put' && mode === 'readwrite' ? quota : null,
        )

        const transaction = base.transaction([MAGASIN_DES_PAGES], 'readwrite')
        const evenements = []
        const demande = transaction.objectStore(MAGASIN_DES_PAGES).put({ chemin: '/dashboard' })

        demande.onerror = () => evenements.push(['requête', demande.error])
        transaction.onerror = () => evenements.push(['transaction', transaction.error])

        await new Promise((resoudre) => {
            transaction.onabort = resoudre
        })

        expect(evenements).toEqual([
            ['requête', quota],
            ['transaction', null],
        ])
        expect(transaction.error).toBe(quota)
        expect(copiesRangees().size).toBe(0)
    })

    it('ne fait échouer que ce que la panne désigne, et la panne se retire', async () => {
        const base = await ouvrirLaBaseDuNavigateur(fabrique)
        const lire = (magasin) => {
            const transaction = base.transaction([magasin], 'readonly')

            return new Promise((resoudre, rejeter) => {
                const demande = transaction.objectStore(magasin).getAll()

                demande.onsuccess = () => resoudre(demande.result)
                demande.onerror = () => rejeter(demande.error)
            })
        }

        fabrique.declarerUnePanne((magasin) => (magasin === MAGASIN_DES_PAGES ? new Error('Disque refusé') : null))

        await expect(lire(MAGASIN_DES_PAGES)).rejects.toThrow('Disque refusé')
        await expect(lire(MAGASIN_DE_L_ETAT)).resolves.toEqual([])

        fabrique.declarerUnePanne(null)

        await expect(lire(MAGASIN_DES_PAGES)).resolves.toEqual([])
    })

    it('refuse une requête faite après avoir attendu autre chose, comme un navigateur', async () => {
        const base = await ouvrirLaBaseDuNavigateur(fabrique)
        const transaction = base.transaction([MAGASIN_DES_PAGES], 'readwrite')

        await new Promise((resoudre) => setTimeout(resoudre, 0))

        expect(() => transaction.objectStore(MAGASIN_DES_PAGES).put({ chemin: '/dashboard' })).toThrow(
            expect.objectContaining({ name: 'TransactionInactiveError' }),
        )
    })

    it('annule tout ce qu’une transaction avait écrit', async () => {
        const base = await ouvrirLaBaseDuNavigateur(fabrique)
        const transaction = base.transaction([MAGASIN_DES_PAGES], 'readwrite')
        const pages = transaction.objectStore(MAGASIN_DES_PAGES)

        pages.put({ chemin: '/dashboard' }).onsuccess = () => transaction.abort()

        await new Promise((resoudre) => {
            transaction.onabort = resoudre
        })

        expect(copiesRangees().size).toBe(0)
    })
})
