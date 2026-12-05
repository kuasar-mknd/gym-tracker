import { afterEach, describe, expect, it, vi } from 'vitest'

import { envelopperLaCoquille } from '@/sw/coquilleServie'
import { ATTRIBUT_DU_MOTIF, ATTRIBUT_D_ATTENTE, pageHorsLigne } from '@/sw/pageHorsLigne'
import { demarrerHorsLigne, estLaCoquille, laisserLaCoquille, pagesSansReseau } from '@/Utils/demarrageHorsLigne'

import { horodatageRecent } from './fileHorsLigne'

/*
 * Le démarrage dans la coquille hors ligne, devant un magasin des copies
 * simulé : ce que `demarrageHorsLigneDepuisLeMagasin.test.js`, qui joue le
 * vrai magasin, ne peut pas lui faire rendre : une lecture sans props, sans
 * version ou sans compte, un magasin qui lève, une coquille sans `<main>`.
 */

const ZIGGY = { url: 'http://localhost:3000', port: 3000, defaults: {}, routes: {} }

afterEach(() => {
    vi.unstubAllGlobals()
})

/**
 * La coquille que le worker sert pour `raison`, sur une fenêtre à elle.
 *
 * @param {string} raison
 * @param {string} adresse
 */
const fenetreDeLaCoquille = async (raison = 'reseau', adresse = '/dashboard') => {
    const precachee = new Response(
        pageHorsLigne({ feuilles: ['/build/assets/main-Cd34.css'], moduleDeLEntree: '/build/assets/main-Ab12.js' }),
    )
    const servie = await envelopperLaCoquille(precachee, raison)
    const document = new DOMParser().parseFromString(await servie.text(), 'text/html')

    return Object.assign(new EventTarget(), { document, location: new URL(adresse, 'http://localhost:3000') })
}

/** Ce que le magasin lit au démarrage, quand une copie récente existe sans que l'adresse ait la sienne. */
const lecture = (surcharge = {}) => ({
    compte: '7',
    copie: null,
    plusRecente: {
        page: { component: 'Dashboard', url: '/dashboard', props: { auth: { user: { id: 7, active_workout: null } } } },
        copieDu: 1,
        ziggy: ZIGGY,
    },
    copies: [],
    ...surcharge,
})

const magasinDe =
    (lectureRendue, extras = {}) =>
    () => ({ lireAuDemarrage: async () => lectureRendue, ...extras })

const donneesMontees = (fenetre) => JSON.parse(fenetre.document.querySelector('script[data-page="app"]').textContent)

describe('la coquille, sur un document qui se refuse', () => {
    it('ne se reconnaît pas quand le document refuse qu’on lise sa marque', () => {
        const document = {
            documentElement: {
                hasAttribute: () => {
                    throw new Error('document inaccessible')
                },
            },
        }

        expect(estLaCoquille(document)).toBe(false)
    })

    it('recharge par la fenêtre, et attend la réponse du worker, quand on ne lui donne ni l’un ni l’autre', async () => {
        const fenetre = await fenetreDeLaCoquille('delai')
        const recharger = vi.fn()

        fenetre.location = { reload: recharger }
        vi.stubGlobal('location', { href: 'http://localhost:3000/dashboard', reload: recharger })
        laisserLaCoquille({ fenetre })

        fenetre.document.querySelector(`[${ATTRIBUT_D_ATTENTE}]`).click()
        await vi.waitUntil(() => recharger.mock.calls.length === 1)

        fenetre.dispatchEvent(new Event('online'))

        expect(recharger).toHaveBeenCalledTimes(2)
    })

    it('se passe du motif et du bouton qu’une coquille servie au délai n’aurait pas', async () => {
        const fenetre = await fenetreDeLaCoquille('delai')

        fenetre.document.querySelector(`[${ATTRIBUT_DU_MOTIF}]`).remove()
        fenetre.document.querySelector(`[${ATTRIBUT_D_ATTENTE}]`).remove()

        expect(() => laisserLaCoquille({ fenetre, recharger: () => {} })).not.toThrow()
    })
})

describe('pagesSansReseau', () => {
    it('range après les pages gardées une copie dont le composant n’est plus dans la liste blanche', () => {
        const copies = [
            { chemin: '/ancienne', composant: 'Page/Disparue', copieDu: 9 },
            { chemin: '/dashboard', composant: 'Dashboard', copieDu: 1 },
        ]

        expect(pagesSansReseau(copies, null).map(({ chemin }) => chemin)).toEqual(['/dashboard', '/ancienne'])
    })
})

describe('demarrerHorsLigne, devant un magasin simulé', () => {
    it('laisse la coquille telle quelle quand la lecture du magasin lève', async () => {
        const fenetre = await fenetreDeLaCoquille()
        const magasin = () => ({
            lireAuDemarrage: async () => {
                throw new Error('lecture impossible')
            },
        })

        expect(await demarrerHorsLigne({ fenetre, magasin, recharger: () => {} })).toEqual({
            montee: false,
            raison: 'indisponible',
        })
        expect(fenetre.document.querySelector('script[data-page]')).toBeNull()
    })

    it('laisse la coquille telle quelle quand elle n’a plus de `<main>` à remplacer', async () => {
        const fenetre = await fenetreDeLaCoquille()

        fenetre.document.querySelector('main').remove()

        expect(await demarrerHorsLigne({ fenetre, magasin: magasinDe(lecture()), recharger: () => {} })).toEqual({
            montee: false,
            raison: 'illisible',
        })
        expect(fenetre.Ziggy).toBeUndefined()
    })

    it('monte la page HorsLigne d’une copie sans version, sans props ni props partagées', async () => {
        const fenetre = await fenetreDeLaCoquille()
        const sansRien = lecture({
            plusRecente: { page: { component: 'Dashboard', url: '/dashboard' }, copieDu: 1, ziggy: ZIGGY },
        })

        const resultat = await demarrerHorsLigne({ fenetre, magasin: magasinDe(sansRien), recharger: () => {} })

        expect(resultat).toMatchObject({ montee: true, raison: 'HorsLigne' })
        expect(donneesMontees(fenetre)).toMatchObject({ component: 'HorsLigne', url: '/dashboard' })
        expect(donneesMontees(fenetre).props.pagesSansReseau).toEqual([])
    })

    it('monte la page HorsLigne, sans séance en attente, quand le magasin ne dit pas à qui est la copie', async () => {
        const fenetre = await fenetreDeLaCoquille('reseau', '/workouts/en-attente/une-cle')
        const sansCompte = lecture({ compte: undefined })

        const resultat = await demarrerHorsLigne({
            fenetre,
            magasin: magasinDe(sansCompte),
            lireLaFile: () => [],
            recharger: () => {},
        })

        expect(resultat).toMatchObject({ montee: true, raison: 'HorsLigne' })
    })

    it('monte la séance en attente d’un titulaire sans nom, d’après une file qui ne nomme pas toujours le compte', async () => {
        const cle = 'cle-de-la-seance'
        const fenetre = await fenetreDeLaCoquille('reseau', `/workouts/en-attente/${cle}`)
        const creation = {
            id: 'q-seance',
            method: 'post',
            url: '/api/v1/workouts',
            data: { started_at: '2026-10-19T08:15:00.000Z' },
            headers: { 'Idempotency-Key': cle },
            timestamp: horodatageRecent(),
        }
        const sansAuth = lecture({
            compte: '',
            plusRecente: { page: { component: 'Dashboard', url: '/dashboard' }, copieDu: 1, ziggy: ZIGGY },
        })

        const resultat = await demarrerHorsLigne({
            fenetre,
            magasin: magasinDe(sansAuth),
            lireLaFile: () => [null, creation],
            recharger: () => {},
        })

        expect(resultat).toMatchObject({ montee: true, raison: 'seance-en-attente' })
        expect(donneesMontees(fenetre)).toMatchObject({
            component: 'Workouts/Show',
            props: { workout: { idempotency_key: cle } },
        })
    })
})
