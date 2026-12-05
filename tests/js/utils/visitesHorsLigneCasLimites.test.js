import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Les cas limites du filet des visites hors ligne, avec un faux routeur : les
 * courses entre une copie qui se sert et un geste plus récent, les évènements
 * sans page ni adresse, et les props différées secourues (#2547).
 *
 * Le module garde son état au niveau du fichier (`reessayer`, le réseau) :
 * chaque cas le recharge à neuf.
 */

const AUTH = { user: { id: 1 }, marqueur: 'initial' }

const pageDuTableauDeBord = () => ({
    component: 'Dashboard',
    url: '/dashboard',
    version: 'v1',
    props: { auth: AUTH },
})

const copieDesExercices = () => ({
    page: { component: 'Exercises/Index', url: '/exercises', version: 'v1', props: { auth: AUTH, exercises: [] } },
    copieDu: 0,
})

let nombreDeVisites = 0

const uneVisite = (surcharges = {}) => ({
    id: `visite-${++nombreDeVisites}`,
    url: new URL('http://localhost/exercises'),
    method: 'get',
    preserveState: false,
    only: [],
    except: [],
    reset: [],
    async: false,
    prefetch: false,
    ...surcharges,
})

const differe = () => {
    let resoudre

    const promesse = new Promise((fin) => {
        resoudre = fin
    })

    return { promesse, resoudre }
}

let module
let reseau
let routeur
let fenetre
let annonces
let gestionnaires
let horloge

const monter = (options = {}) => {
    gestionnaires = {}
    routeur = {
        on: vi.fn((nom, rappel) => {
            gestionnaires[nom] = rappel
        }),
        cancelAll: vi.fn(),
        flushAll: vi.fn(),
        push: vi.fn(),
        reload: vi.fn(),
        replace: vi.fn(),
    }
    fenetre = new EventTarget()
    fenetre.location = new URL('http://localhost/')
    annonces = []
    fenetre.addEventListener(module.EVENEMENT_SANS_RESEAU, (evenement) => annonces.push(evenement.detail))
    horloge = 0

    module.installerLesVisitesHorsLigne({
        routeur,
        fenetre,
        delaiDuReseauLent: 100,
        delaiAvantUneCopie: 50,
        horloge: () => ++horloge,
        ...options,
    })
}

const emettre = (nom, detail = {}) => gestionnaires[nom]({ detail, defaultPrevented: false })

const messages = () => annonces.map((annonce) => annonce.message)

const echecDuReseau = (adresse) => ({ code: 'ERR_NETWORK', ...(adresse ? { url: adresse } : {}) })

beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    module = await import('@/Utils/visitesHorsLigne')
    reseau = await import('@/composables/useEtatDuReseau')
})

afterEach(() => {
    vi.useRealTimers()
})

describe('avant que le filet soit branché', () => {
    it('« Réessayer » ne fait rien et ne rejette rien', async () => {
        await expect(module.reessayerLaCopie()).resolves.toBeUndefined()
    })

    it('exempter une visite nulle ne lève rien', () => {
        expect(() => module.exempterDeLaGardeDesCopies(null)).not.toThrow()
    })
})

describe('la copie de la séance quand la file ne se lit pas', () => {
    it('ne recharge rien, et « Réessayer » dit que les écritures attendent encore', async () => {
        monter({ laSeanceEstEnregistree: vi.fn().mockRejectedValue(new Error('file illisible')) })
        emettre('navigate', {
            type: 'initial',
            page: {
                component: 'Workouts/Show',
                url: '/workouts/1',
                props: { auth: AUTH, horsLigne: { copieDu: 1, raison: 'sans-reseau', datesDesProps: {} } },
            },
        })

        await vi.advanceTimersByTimeAsync(0)
        await module.reessayerLaCopie()

        expect(routeur.reload).not.toHaveBeenCalled()
        expect(messages()).toEqual([module.SEANCE_APRES_SES_ECRITURES])
        expect(module.rechargementDeLaCopie.value).toBe(false)
    })
})

describe('les évènements sans page ni adresse', () => {
    it('une fin de visite inconnue ne dit rien', () => {
        monter()

        emettre('finish', { visit: uneVisite() })

        expect(annonces).toEqual([])
    })

    it('un échec du réseau sans adresse et sans visite en vol ne dit rien et reste muet pour Inertia', () => {
        monter()

        const retour = emettre('networkError', { error: echecDuReseau() })

        expect(retour).toBe(false)
        expect(annonces).toEqual([])
    })

    it('une navigation sans page garde la page affichée : une copie bloque encore les écritures', () => {
        monter()
        emettre('navigate', {
            type: 'initial',
            page: { component: 'Exercises/Index', url: '/exercises', props: { auth: AUTH, horsLigne: { copieDu: 1 } } },
        })

        emettre('navigate', { type: 'history' })

        const retour = emettre('before', { visit: uneVisite({ method: 'post' }) })

        expect(retour).toBe(false)
        expect(messages()).toEqual([module.ECRITURE_DEPUIS_UNE_COPIE])
    })

    it('une réponse sans adresse ne marque aucune visite comme répondue : la copie se sert encore', async () => {
        const lireUneCopie = vi.fn().mockResolvedValue(copieDesExercices())

        monter({ lireUneCopie, importerLeComposant: vi.fn().mockResolvedValue({}) })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })
        emettre('start', { visit: uneVisite() })

        emettre('beforeUpdate', {})
        await vi.advanceTimersByTimeAsync(50)

        expect(routeur.push).toHaveBeenCalledTimes(1)
    })

    it('une réponse à l’adresse de la visite la marque répondue : la copie ne passe plus devant elle', async () => {
        const lireUneCopie = vi.fn().mockResolvedValue(copieDesExercices())

        monter({ lireUneCopie })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })
        emettre('start', { visit: uneVisite() })

        emettre('beforeUpdate', { page: { url: '/exercises' } })
        await vi.advanceTimersByTimeAsync(50)

        expect(lireUneCopie).not.toHaveBeenCalled()
        expect(routeur.push).not.toHaveBeenCalled()
    })

    it('une visite vers une autre origine n’a pas de copie à servir', async () => {
        const lireUneCopie = vi.fn().mockResolvedValue(copieDesExercices())

        monter({ lireUneCopie })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })
        emettre('start', { visit: uneVisite({ url: new URL('https://autre.example/exercises') }) })

        await vi.advanceTimersByTimeAsync(50)

        expect(lireUneCopie).not.toHaveBeenCalled()
    })
})

describe('la copie servie à un geste près', () => {
    const lancerLaVisite = (lireUneCopie, importerLeComposant) => {
        monter({ lireUneCopie, importerLeComposant })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })

        return emettre('start', { visit: uneVisite() })
    }

    it('sert la copie au bout du délai quand rien d’autre n’est arrivé', async () => {
        lancerLaVisite(vi.fn().mockResolvedValue(copieDesExercices()), vi.fn().mockResolvedValue({}))

        await vi.advanceTimersByTimeAsync(50)

        expect(routeur.cancelAll).toHaveBeenCalledWith({ async: false, prefetch: false })
        expect(routeur.push).toHaveBeenCalledWith(expect.objectContaining({ component: 'Exercises/Index' }))
    })

    it('l’abandonne quand un retour dans l’historique arrive pendant l’import du morceau', async () => {
        const import_ = differe()
        const lireUneCopie = vi.fn().mockResolvedValue(copieDesExercices())

        lancerLaVisite(lireUneCopie, () => import_.promesse)
        await vi.advanceTimersByTimeAsync(50)

        emettre('navigate', { type: 'history', page: pageDuTableauDeBord() })
        import_.resoudre({})
        await vi.advanceTimersByTimeAsync(0)

        expect(lireUneCopie).toHaveBeenCalledTimes(1)
        expect(routeur.push).not.toHaveBeenCalled()
        expect(routeur.cancelAll).not.toHaveBeenCalled()
    })

    it('l’abandonne quand un retour dans l’historique arrive pendant la relecture du magasin', async () => {
        const relecture = differe()
        const lireUneCopie = vi
            .fn()
            .mockResolvedValueOnce(copieDesExercices())
            .mockImplementationOnce(() => relecture.promesse)

        lancerLaVisite(lireUneCopie, vi.fn().mockResolvedValue({}))
        await vi.advanceTimersByTimeAsync(50)

        emettre('navigate', { type: 'history', page: pageDuTableauDeBord() })
        relecture.resoudre(copieDesExercices())
        await vi.advanceTimersByTimeAsync(0)

        expect(lireUneCopie).toHaveBeenCalledTimes(2)
        expect(routeur.push).not.toHaveBeenCalled()
    })

    it('dit « page indisponible » quand le magasin ne se lit pas, après un échec du réseau', async () => {
        monter({ lireUneCopie: vi.fn().mockRejectedValue(new Error('magasin fermé')) })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })
        emettre('start', { visit: uneVisite() })

        const retour = emettre('networkError', { error: echecDuReseau('http://localhost/exercises') })
        await vi.advanceTimersByTimeAsync(0)

        expect(retour).toBe(false)
        expect(routeur.push).not.toHaveBeenCalled()
        expect(messages()).toContain(module.PAGE_INDISPONIBLE)
    })
})

describe('l’échec d’un préchargement en arrière-plan', () => {
    it('vide le cache, ne dit rien, et n’a pas d’autre visite à désigner', () => {
        monter()
        const prechargement = uneVisite({ prefetch: true })

        emettre('start', { visit: prechargement })
        const retour = emettre('networkError', { error: echecDuReseau('http://localhost/exercises') })

        expect(retour).toBe(false)
        expect(routeur.flushAll).toHaveBeenCalledTimes(1)
        expect(annonces).toEqual([])
    })
})

describe('le `auth` que la copie sert', () => {
    const servirApresUneReponse = async (visite) => {
        const lireUneCopie = vi.fn().mockResolvedValue(copieDesExercices())

        monter({ lireUneCopie, importerLeComposant: vi.fn().mockResolvedValue({}) })
        emettre('navigate', { type: 'initial', page: pageDuTableauDeBord() })
        emettre('start', { visit: visite })
        emettre('success', {
            visitId: visite.id,
            page: {
                component: 'Dashboard',
                url: '/dashboard',
                props: { auth: { user: { id: 1 }, marqueur: 'reponse' } },
            },
        })
        emettre('finish', { visit: visite })

        // Une autre visite, sans réponse, qui échoue : sa copie se sert.
        const suivante = uneVisite()

        emettre('start', { visit: suivante })
        emettre('networkError', { error: echecDuReseau('http://localhost/exercises') })
        await vi.advanceTimersByTimeAsync(0)

        return routeur.push.mock.calls[0][0].props.auth.marqueur
    }

    it('prend celui d’une réponse complète du serveur', async () => {
        expect(await servirApresUneReponse(uneVisite({ url: new URL('http://localhost/dashboard') }))).toBe('reponse')
    })

    it('prend celui d’une réponse dont la visite ne dit ni only, ni except, ni reset', async () => {
        const visite = uneVisite({ url: new URL('http://localhost/dashboard'), async: true })

        delete visite.only
        delete visite.except
        delete visite.reset

        expect(await servirApresUneReponse(visite)).toBe('reponse')
    })

    it.each([
        ['only', { only: ['exercises'] }],
        ['except', { except: ['exercises'] }],
        ['reset', { reset: ['exercises'] }],
    ])('ignore celui d’une réponse partielle (%s)', async (_nom, partielle) => {
        const visite = uneVisite({ url: new URL('http://localhost/dashboard'), async: true, ...partielle })

        expect(await servirApresUneReponse(visite)).toBe('initial')
    })
})

describe('les props différées secourues', () => {
    const pageDesStats = (surcharges = {}) => ({
        component: 'Stats/Index',
        url: '/stats',
        initialDeferredProps: { default: ['stats'] },
        props: { auth: AUTH },
        ...surcharges,
    })

    const visiteDesStats = (surcharges = {}) =>
        uneVisite({
            url: new URL('http://localhost/stats'),
            async: true,
            preserveState: true,
            only: ['stats'],
            deferredProps: true,
            ...surcharges,
        })

    const finirEnEchec = (visite) => {
        emettre('start', { visit: visite })
        emettre('networkError', { error: echecDuReseau('http://localhost/stats') })
        emettre('finish', { visit: visite })
    }

    it('passe les props absentes dans rescuedProps, avec celles déjà secourues', () => {
        monter()
        emettre('navigate', { type: 'initial', page: pageDesStats({ rescuedProps: ['deja'] }) })

        finirEnEchec(visiteDesStats())

        expect(routeur.replace).toHaveBeenCalledWith(expect.objectContaining({ rescuedProps: ['deja', 'stats'] }))
    })

    it('secourt une page sans props quand la visite les nomme', () => {
        monter()
        emettre('navigate', { type: 'initial', page: { ...pageDesStats(), props: undefined } })

        finirEnEchec(visiteDesStats())

        expect(routeur.replace).toHaveBeenCalledWith(expect.objectContaining({ rescuedProps: ['stats'] }))
    })

    it('ne secourt rien sans page affichée', () => {
        monter()

        finirEnEchec(visiteDesStats())

        expect(routeur.replace).not.toHaveBeenCalled()
    })

    it('ne secourt rien sur une copie', () => {
        monter()
        emettre('navigate', {
            type: 'initial',
            page: pageDesStats({ props: { auth: AUTH, horsLigne: { copieDu: 1 } } }),
        })

        finirEnEchec(visiteDesStats())

        expect(routeur.replace).not.toHaveBeenCalled()
    })

    it('ne secourt rien pour une autre page que celle affichée', () => {
        monter()
        emettre('navigate', { type: 'initial', page: pageDesStats() })

        const visite = visiteDesStats({ url: new URL('http://localhost/tools') })

        emettre('start', { visit: visite })
        emettre('networkError', { error: echecDuReseau('http://localhost/tools') })
        emettre('finish', { visit: visite })

        expect(routeur.replace).not.toHaveBeenCalled()
    })

    it('ne secourt rien quand la visite ne nomme aucune prop annoncée', () => {
        monter()
        emettre('navigate', { type: 'initial', page: pageDesStats() })

        finirEnEchec(visiteDesStats({ only: ['autre'] }))
        finirEnEchec(visiteDesStats({ only: undefined }))

        expect(routeur.replace).not.toHaveBeenCalled()
    })

    it('les redemande une fois au retour du serveur quand elles manquent encore', async () => {
        monter()
        emettre('navigate', { type: 'initial', page: pageDesStats() })
        finirEnEchec(visiteDesStats())

        reseau.noterQueLeServeurRepond()
        await vi.advanceTimersByTimeAsync(0)

        expect(routeur.reload).toHaveBeenCalledWith(expect.objectContaining({ only: ['stats'] }))
    })

    it('ne redemande rien quand la page les a reçues entre-temps', async () => {
        monter()
        emettre('navigate', { type: 'initial', page: pageDesStats() })
        finirEnEchec(visiteDesStats())
        emettre('navigate', { type: 'replace', page: pageDesStats({ props: { auth: AUTH, stats: { total: 3 } } }) })

        reseau.noterQueLeServeurRepond()
        await vi.advanceTimersByTimeAsync(0)
        reseau.noterQueLeServeurRepond()
        await vi.advanceTimersByTimeAsync(0)

        expect(routeur.reload).not.toHaveBeenCalled()
    })

    it('les redemande aussi pour une page restée sans props', async () => {
        monter()
        emettre('navigate', { type: 'initial', page: { ...pageDesStats(), props: undefined } })
        finirEnEchec(visiteDesStats())
        emettre('navigate', { type: 'replace', page: { ...pageDesStats(), props: undefined } })

        reseau.noterQueLeServeurRepond()
        await vi.advanceTimersByTimeAsync(0)

        expect(routeur.reload).toHaveBeenCalledWith(expect.objectContaining({ only: ['stats'] }))
    })
})
