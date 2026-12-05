import { afterEach, describe, expect, it, vi } from 'vitest'

import { documentVenuDuReseau, installerLEcritureDesCopies, propsRecues } from '@/Utils/ecritureDesCopies'

/*
 * L'écriture des copies, devant un routeur et un magasin simulés : ce que
 * `ecritureDesCopiesAvecInertia.test.js`, qui joue le vrai client, ne fait pas
 * arriver : des évènements sans page ni identifiant, des visites en nombre, une
 * page qu'on ne sait pas copier, une écriture décidée puis débranchée.
 */

const desinstallations = []

afterEach(() => {
    desinstallations.splice(0).forEach((desinstaller) => desinstaller())
})

/** Une page d'un compte que la liste blanche garde, comme le serveur la rend. */
const pageDe = (surcharge = {}) => ({
    component: 'Dashboard',
    url: '/dashboard',
    version: 'v1',
    encryptHistory: true,
    clearHistory: false,
    props: { errors: {}, auth: { user: { id: 7, active_workout: null } }, recentWorkouts: [{ id: 1 }] },
    ...surcharge,
})

/** Un routeur qui garde ses écouteurs, et les joue à la demande. */
const creerLeRouteur = ({ rendUnArret = true } = {}) => {
    const ecouteurs = new Map()

    return {
        on: (nom, rappel) => {
            ecouteurs.set(nom, rappel)

            return rendUnArret ? () => ecouteurs.delete(nom) : undefined
        },
        emettre: (nom, detail) => ecouteurs.get(nom)({ detail }),
        ecouteurs,
    }
}

const magasinSimule = (surcharge = {}) => ({
    generationCourante: () => 1,
    entretenir: vi.fn(async () => {}),
    ecrireUneCopie: vi.fn(async () => 'ecrite'),
    completerUneCopie: vi.fn(async () => 'ecrite'),
    retirerLesSeancesQuiNeSontPlusEnCours: vi.fn(async () => {}),
    noterUnRejeu: vi.fn(),
    oublierLesCopies: vi.fn(),
    lireUneCopie: vi.fn(),
    ...surcharge,
})

/** Installe l'écriture sur un routeur et un magasin simulés, au repos immédiat sauf `planifier`. */
const installer = ({ routeur = creerLeRouteur(), magasin = magasinSimule(), ...options } = {}) => {
    const ecriture = installerLEcritureDesCopies({
        routeur,
        magasin,
        fenetre: window,
        pageInitiale: null,
        tableDesRoutes: () => ({ url: 'http://localhost', routes: {} }),
        planifier: (tache) => tache(),
        ...options,
    })

    desinstallations.push(ecriture.desinstaller)

    return { ecriture, routeur, magasin }
}

/** Joue une visite complète : son départ, la page posée, puis sa réponse. */
const jouerUneVisite = async (routeur, ecriture, { visite, page }) => {
    routeur.emettre('before', { visit: visite })
    routeur.emettre('beforeUpdate', { page })
    routeur.emettre('success', { page, visitId: visite.id })
    await ecriture.ecrituresFinies()
}

describe('les visites, sans client d’Inertia', () => {
    it('garde la page d’une visite qui ne demande ni only, ni except, ni reset', async () => {
        const { ecriture, routeur, magasin } = installer()
        const page = pageDe()

        await jouerUneVisite(routeur, ecriture, { visite: { id: 'v1' }, page })

        expect(magasin.ecrireUneCopie).toHaveBeenCalledOnce()
        expect(magasin.ecrireUneCopie.mock.calls[0][0]).toMatchObject({ component: 'Dashboard', url: '/dashboard' })
    })

    it('complète la copie d’une visite partielle, même quand aucune page n’était affichée avant elle', async () => {
        const { ecriture, routeur, magasin } = installer()

        await jouerUneVisite(routeur, ecriture, { visite: { id: 'v1', only: ['recentWorkouts'] }, page: pageDe() })

        expect(magasin.completerUneCopie).toHaveBeenCalledOnce()
        expect(magasin.completerUneCopie.mock.calls[0][1]).toEqual(['recentWorkouts'])
        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()
    })

    it('ignore un évènement `before` sans visite ni identifiant', async () => {
        const { ecriture, routeur, magasin } = installer()
        const page = pageDe()

        routeur.emettre('before', undefined)
        routeur.emettre('before', { visit: {} })
        routeur.emettre('beforeUpdate', { page })
        routeur.emettre('success', { page, visitId: undefined })
        await ecriture.ecrituresFinies()

        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()
    })

    it('n’en retient que trente-deux : la plus ancienne n’a plus de forme, la dernière garde la sienne', async () => {
        const { ecriture, routeur, magasin } = installer()
        const page = pageDe()

        for (let id = 1; id <= 33; id++) {
            routeur.emettre('before', { visit: { id } })
        }

        routeur.emettre('beforeUpdate', { page })
        routeur.emettre('success', { page, visitId: 1 })
        await ecriture.ecrituresFinies()
        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()

        routeur.emettre('beforeUpdate', { page })
        routeur.emettre('success', { page, visitId: 33 })
        await ecriture.ecrituresFinies()
        expect(magasin.ecrireUneCopie).toHaveBeenCalledOnce()
    })

    it('ne garde rien d’une réponse que le routeur n’a pas posée, ni d’une mise à jour sans page', async () => {
        const { ecriture, routeur, magasin } = installer()

        routeur.emettre('before', { visit: { id: 'v1' } })
        routeur.emettre('beforeUpdate', undefined)
        routeur.emettre('navigate', undefined)
        routeur.emettre('success', { page: pageDe(), visitId: 'v1' })
        await ecriture.ecrituresFinies()

        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()
    })

    it('ne change d’origine, au retour de l’historique, que pour une entrée qui porte une page', () => {
        const { ecriture } = installer()

        expect(ecriture.origineDeLaPage()).toBe('aucune')

        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))
        expect(ecriture.origineDeLaPage()).toBe('aucune')

        window.dispatchEvent(new PopStateEvent('popstate', { state: { page: pageDe() } }))
        expect(ecriture.origineDeLaPage()).toBe('historique')
    })
})

describe('ce qui ne se copie pas', () => {
    it('laisse une page dont les props ne se clonent pas, gardée ou complétée', async () => {
        const { ecriture, magasin } = installer()
        const page = pageDe({ props: { ...pageDe().props, rappel: () => {} } })

        ecriture.garder(page)
        ecriture.completer(page, ['rappel'])
        await ecriture.ecrituresFinies()

        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()
        expect(magasin.completerUneCopie).not.toHaveBeenCalled()
    })

    it('ne complète pas une page qui ne mérite pas de copie, ni une page sans les props reçues', async () => {
        const { ecriture, magasin } = installer()

        ecriture.completer(pageDe({ encryptHistory: false }), ['recentWorkouts'])
        ecriture.completer(pageDe({ props: undefined }), ['recentWorkouts'])
        ecriture.completer(pageDe(), ['auth', 'absente'])
        await ecriture.ecrituresFinies()

        expect(magasin.completerUneCopie).not.toHaveBeenCalled()
    })

    it('nomme les props d’une réponse partielle sans props, et rend faux un document dont la lecture lève', () => {
        expect(propsRecues({ only: [], except: ['stats'], reset: [] }, {})).toEqual([])

        const fenetre = {
            get performance() {
                throw new Error('performance inaccessible')
            },
        }

        expect(documentVenuDuReseau(fenetre)).toBe(false)
    })
})

describe('l’écriture débranchée', () => {
    it('n’écrit pas ce qui était décidé avant, et ne décide plus rien', async () => {
        const taches = []
        const { ecriture, magasin } = installer({ planifier: (tache) => taches.push(tache) })

        ecriture.garder(pageDe())
        ecriture.desinstaller()
        ecriture.garder(pageDe())
        ecriture.completer(pageDe(), ['recentWorkouts'])
        taches.forEach((tache) => tache())
        await ecriture.ecrituresFinies()

        expect(magasin.entretenir).not.toHaveBeenCalled()
        expect(magasin.ecrireUneCopie).not.toHaveBeenCalled()
        expect(magasin.completerUneCopie).not.toHaveBeenCalled()
    })

    it('se désinstalle sans erreur une seconde fois, et quand le routeur ne rend aucun arrêt', () => {
        const { ecriture } = installer({ routeur: creerLeRouteur({ rendUnArret: false }) })

        ecriture.desinstaller()

        expect(() => ecriture.desinstaller()).not.toThrow()
    })

    it('se tait quand l’écriture décidée échoue', async () => {
        const magasin = magasinSimule({ entretenir: vi.fn(() => Promise.reject(new Error('base refusée'))) })
        const { ecriture } = installer({ magasin })

        await expect(ecriture.ecrituresFinies()).resolves.toBeUndefined()
    })
})
