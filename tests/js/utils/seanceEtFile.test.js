import { describe, it, expect } from 'vitest'
import {
    cleDeLaCreation,
    entreeDeLaRangee,
    estUneCreationDeSeance,
    estUneAdresseDEcritureDeLaSeance,
    estUneEcritureDeLaSeance,
    estUneFinDeSeance,
    finDeLaSeanceEnFile,
    identifiantEnFile,
    seanceConnueDuServeur,
    seanceDeLEcriture,
    superposerLaFile,
} from '@/Utils/seanceEtFile'

/*
 * La séance rendue par le serveur, avec par-dessus ce qui attend encore dans la
 * file hors ligne (#2048). Les entrées sont écrites comme `SyncService` les range :
 * l'adresse que Ziggy a rendue, la charge, la clé d'idempotence d'une création,
 * l'adresse de rattrapage, le compte.
 */

const SQUAT = { id: 7, name: 'Squat', type: 'strength', category: 'Jambes' }
const COURSE = { id: 8, name: 'Course', type: 'cardio', category: 'Cardio' }

const seance = () => ({
    id: 5,
    name: 'Séance',
    workout_lines: [
        {
            id: 1,
            exercise_id: 7,
            exercise: SQUAT,
            sets: [
                { id: 11, weight: 80, reps: 5, is_completed: true, is_warmup: false },
                { id: 12, weight: 85, reps: 3, is_completed: false, is_warmup: false },
            ],
        },
        { id: 2, exercise_id: 8, exercise: COURSE, sets: [{ id: 21, distance_km: 5, duration_seconds: 1500 }] },
    ],
})

let numero = 0

/** Une entrée de file, telle que `SyncService.addToQueue` l'écrit. */
const entree = (method, url, data, extra = {}) => ({
    method,
    url,
    data,
    headers: method === 'post' ? { 'Idempotency-Key': `cle-${numero}` } : {},
    id: `q${++numero}`,
    timestamp: '2026-10-12T18:04:00.000Z',
    compte: '1',
    ...extra,
})

const creationDeSerie = (data, extra = {}) =>
    entree('post', '/api/v1/sets', data, { ajusterPar: '/api/v1/sets/__produit__', ...extra })

const ecran = (copie) => copie.workout_lines.map((ligne) => [ligne.id, ligne.sets.map((serie) => serie.id)])

describe('superposer la file à la séance du serveur', () => {
    it('rend une copie, lignes en tableau, sans toucher à la séance ni aux entrées', () => {
        const duServeur = { id: 5, workout_lines: { a: { id: 1, exercise: SQUAT, sets: [] } } }
        const entrees = [creationDeSerie({ workout_line_id: 1, is_completed: false, weight: 60, reps: 8 })]
        const avant = JSON.stringify([duServeur, entrees])

        const copie = superposerLaFile(duServeur, entrees)

        expect(JSON.stringify([duServeur, entrees])).toBe(avant)
        expect(copie.workout_lines).toHaveLength(1)
        expect(copie.workout_lines[0].sets).toHaveLength(1)
        expect(superposerLaFile(seance(), [])).toEqual(seance())
        expect(superposerLaFile({ id: 5 }, undefined).workout_lines).toEqual([])
    })

    it('montre une série créée hors ligne, cochée et saisie, sous son entrée de file', () => {
        const creation = creationDeSerie({ workout_line_id: 1, is_completed: true, weight: 82.5, reps: 7 })

        const copie = superposerLaFile(seance(), [creation])

        expect(ecran(copie)).toEqual([
            [1, [11, 12, `temp-q${creation.id}`]],
            [2, [21]],
        ])
        expect(copie.workout_lines[0].sets[2]).toEqual({
            id: `temp-q${creation.id}`,
            _rowKey: `temp-q${creation.id}`,
            is_completed: true,
            is_warmup: false,
            weight: 82.5,
            reps: 7,
        })
    })

    it('montre un exercice créé hors ligne, avec ses séries qui l’attendent en file', () => {
        const ligne = entree('post', 'https://example.org/api/v1/workout-lines', { workout_id: 5, exercise_id: 8 })
        const premiere = creationDeSerie({
            workout_line_id: { enAttenteDe: ligne.id },
            is_completed: false,
            distance_km: 3,
            duration_seconds: 900,
        })
        const seconde = creationDeSerie({ workout_line_id: { enAttenteDe: ligne.id }, is_completed: true })

        const copie = superposerLaFile(seance(), [ligne, premiere, seconde], { exercices: [SQUAT, COURSE] })

        expect(ecran(copie)).toEqual([
            [1, [11, 12]],
            [2, [21]],
            [`temp-q${ligne.id}`, [`temp-q${premiere.id}`, `temp-q${seconde.id}`]],
        ])
        expect(copie.workout_lines[2]).toMatchObject({
            _rowKey: `temp-q${ligne.id}`,
            exercise_id: 8,
            exercise: COURSE,
            order: 2,
            notes: null,
            recommended_values: null,
        })
        expect(copie.workout_lines[2].exercise).not.toBe(COURSE)
        expect(copie.workout_lines[2].sets[0]).toMatchObject({ distance_km: 3, duration_seconds: 900 })
    })

    it('montre un exercice que la liste ne connaît plus, sa création attendant encore', () => {
        const ligne = entree('post', '/api/v1/workout-lines', { workout_id: 5, exercise_id: 99 })

        const copie = superposerLaFile(seance(), [ligne], { exercices: [SQUAT] })

        expect(copie.workout_lines[2].exercise).toEqual({ id: 99, name: 'Exercice', type: 'strength' })
    })

    it('applique les modifications et les suppressions, rattrapages et annulations compris', () => {
        const copie = superposerLaFile(seance(), [
            entree('patch', '/api/v1/sets/11', { weight: 82.5, is_completed: false }),
            entree('put', '/api/v1/sets/21', { distance_km: 6 }),
            entree('delete', '/api/v1/sets/12'),
            entree('delete', '/api/v1/sets/999', undefined, { annulation: true }),
        ])

        expect(ecran(copie)).toEqual([
            [1, [11]],
            [2, [21]],
        ])
        expect(copie.workout_lines[0].sets[0]).toMatchObject({ id: 11, weight: 82.5, reps: 5, is_completed: false })
        expect(copie.workout_lines[1].sets[0]).toMatchObject({ distance_km: 6 })
    })

    it('retire un exercice supprimé hors ligne, et ne montre pas ce que la personne a retiré de l’écran', () => {
        const retiree = creationDeSerie(
            { workout_line_id: 1, is_completed: false, weight: 60, reps: 8 },
            { tentee: true, aAnnuler: '/api/v1/sets/__produit__' },
        )
        const ligneRetiree = entree(
            'post',
            '/api/v1/workout-lines',
            { workout_id: 5, exercise_id: 7 },
            { tentee: true, aAnnuler: '/api/v1/workout-lines/__produit__' },
        )

        const copie = superposerLaFile(seance(), [entree('delete', '/api/v1/workout-lines/2'), retiree, ligneRetiree], {
            exercices: [SQUAT],
        })

        expect(ecran(copie)).toEqual([[1, [11, 12]]])
    })

    /*
     * Une création partie sans réponse a pu atteindre le serveur : la séance
     * rechargée porte déjà ce qu'elle a produit, sous sa clé d'idempotence.
     */
    it('ne montre pas deux fois une création arrivée au serveur dont la réponse s’est perdue', () => {
        const duServeur = seance()
        duServeur.workout_lines[0].sets[1].idempotency_key = 'cle-serie-arrivee'
        duServeur.workout_lines.push({
            id: 3,
            exercise_id: 8,
            exercise: COURSE,
            sets: [],
            idempotency_key: 'cle-ligne',
        })
        duServeur.workout_lines.push({
            id: 4,
            exercise_id: 7,
            exercise: SQUAT,
            sets: [],
            idempotency_key: 'cle-retiree',
        })

        const serieArrivee = creationDeSerie(
            { workout_line_id: 1, is_completed: true, weight: 85, reps: 6 },
            { tentee: true, headers: { 'Idempotency-Key': 'cle-serie-arrivee' } },
        )
        const ligneArrivee = entree(
            'post',
            '/api/v1/workout-lines',
            { workout_id: 5, exercise_id: 8 },
            { tentee: true, headers: { 'Idempotency-Key': 'cle-ligne' } },
        )
        const sousLaLigneArrivee = creationDeSerie({
            workout_line_id: { enAttenteDe: ligneArrivee.id },
            is_completed: false,
            distance_km: 2,
        })
        const ligneRetiree = entree(
            'post',
            '/api/v1/workout-lines',
            { workout_id: 5, exercise_id: 7 },
            {
                tentee: true,
                aAnnuler: '/api/v1/workout-lines/__produit__',
                headers: { 'Idempotency-Key': 'cle-retiree' },
            },
        )

        const copie = superposerLaFile(duServeur, [serieArrivee, ligneArrivee, sousLaLigneArrivee, ligneRetiree], {
            exercices: [SQUAT, COURSE],
        })

        expect(ecran(copie)).toEqual([
            [1, [11, 12]],
            [2, [21]],
            [3, [`temp-q${sousLaLigneArrivee.id}`]],
        ])
        expect(copie.workout_lines[0].sets[1]).toMatchObject({ id: 12, weight: 85, reps: 6, is_completed: true })
    })

    it('retire une série arrivée au serveur que la personne a supprimée depuis', () => {
        const duServeur = seance()
        duServeur.workout_lines[0].sets[1].idempotency_key = 'cle-serie-retiree'

        const copie = superposerLaFile(duServeur, [
            creationDeSerie(
                { workout_line_id: 1, is_completed: false, weight: 85, reps: 3 },
                {
                    tentee: true,
                    aAnnuler: '/api/v1/sets/__produit__',
                    headers: { 'Idempotency-Key': 'cle-serie-retiree' },
                },
            ),
            // Une clé qu'aucune rangée ne porte : la création n'est pas arrivée, elle se superpose.
            creationDeSerie({ workout_line_id: 1, is_completed: false, weight: 90, reps: 1 }, { headers: {} }),
        ])

        expect(ecran(copie)[0][1]).toEqual([11, expect.stringMatching(/^temp-q/)])
    })

    it('reprend l’ordre des exercices et des séries, ceux qu’il ne nomme pas à la suite', () => {
        const nouvelle = creationDeSerie({ workout_line_id: 1, is_completed: false, weight: 90, reps: 1 })
        const ligne = entree('post', '/api/v1/workout-lines', { workout_id: 5, exercise_id: 7 })

        const copie = superposerLaFile(
            seance(),
            [
                entree('patch', '/api/v1/workout-lines/1/set-order', { sets: [12, 11] }),
                nouvelle,
                ligne,
                entree('patch', '/api/v1/workouts/5/line-order', { lines: [2, 1] }),
            ],
            { exercices: [SQUAT] },
        )

        expect(ecran(copie)).toEqual([
            [2, [21]],
            [1, [12, 11, `temp-q${nouvelle.id}`]],
            [`temp-q${ligne.id}`, []],
        ])
    })

    it('ignore ce qui concerne une autre séance, ou rien de la séance', () => {
        const copie = superposerLaFile(seance(), [
            entree('post', '/api/v1/workout-lines', { workout_id: 6, exercise_id: 7 }),
            creationDeSerie({ workout_line_id: 40, is_completed: false, weight: 50, reps: 5 }),
            creationDeSerie({ workout_line_id: { enAttenteDe: 'absente' }, is_completed: false }),
            entree('patch', '/api/v1/sets/40', { weight: 1 }),
            entree('delete', '/api/v1/workout-lines/40'),
            entree('patch', '/api/v1/workouts/6/line-order', { lines: [2, 1] }),
            entree('patch', '/api/v1/workout-lines/40/set-order', { sets: [1] }),
            entree('patch', '/profile/preferences', { notify: true }),
            entree('get', '/api/v1/sets'),
        ])

        expect(copie).toEqual(seance())
    })

    /*
     * L'entrée d'historique d'une visite plus ancienne de la même séance n'a
     * pas l'exercice ajouté en ligne depuis : la série mise en file sous lui
     * ne trouvait plus sa ligne et disparaissait avec lui, alors que la file
     * la gardait, et la personne la refaisait (#2048).
     */
    it('reconstruit la ligne réelle qu’une série en file nomme, d’après le contexte de son entrée', () => {
        const contexte = { workout_id: 5, exercise_id: 7 }
        const premiere = creationDeSerie(
            { workout_line_id: 70, is_completed: true, weight: 60, reps: 10 },
            { contexte },
        )
        const seconde = creationDeSerie({ workout_line_id: '70', is_completed: false, weight: 62.5 }, { contexte })
        const inconnue = creationDeSerie(
            { workout_line_id: 71, is_completed: false, reps: 3 },
            { contexte: { workout_id: '5', exercise_id: 99 } },
        )

        const copie = superposerLaFile(seance(), [premiere, seconde, inconnue], { exercices: [SQUAT, COURSE] })

        expect(ecran(copie)).toEqual([
            [1, [11, 12]],
            [2, [21]],
            [70, [`temp-q${premiere.id}`, `temp-q${seconde.id}`]],
            [71, [`temp-q${inconnue.id}`]],
        ])
        expect(copie.workout_lines[2]).toEqual({
            id: 70,
            exercise_id: 7,
            exercise: SQUAT,
            sets: copie.workout_lines[2].sets,
            order: 2,
            notes: null,
            recommended_values: null,
        })
        expect(copie.workout_lines[2].sets[0]).toMatchObject({ is_completed: true, weight: 60, reps: 10 })
        // Un exercice que la liste ne connaît pas reste montré : la série attend encore.
        expect(copie.workout_lines[3].exercise).toEqual({ id: 99, name: 'Exercice', type: 'strength' })
    })

    it('ne reconstruit rien pour une autre séance, sans contexte, sous une ligne encore en file, ni pour une création retirée', () => {
        const contexte = { workout_id: 5, exercise_id: 7 }
        const copie = superposerLaFile(
            seance(),
            [
                creationDeSerie(
                    { workout_line_id: 70, is_completed: false },
                    { contexte: { ...contexte, workout_id: 6 } },
                ),
                creationDeSerie({ workout_line_id: 71, is_completed: false }),
                creationDeSerie({ workout_line_id: 72, is_completed: false }, { contexte: { workout_id: 5 } }),
                creationDeSerie({ workout_line_id: { enAttenteDe: 'absente' }, is_completed: false }, { contexte }),
                creationDeSerie({ workout_line_id: 'temp-4', is_completed: false }, { contexte }),
                creationDeSerie(
                    { workout_line_id: 73, is_completed: false },
                    { contexte, tentee: true, aAnnuler: '/api/v1/sets/__produit__' },
                ),
            ],
            { exercices: [SQUAT] },
        )

        expect(copie).toEqual(seance())
    })

    it('retire la ligne reconstruite quand la file la retire ensuite', () => {
        const copie = superposerLaFile(
            seance(),
            [
                creationDeSerie(
                    { workout_line_id: 70, is_completed: true },
                    { contexte: { workout_id: 5, exercise_id: 7 } },
                ),
                entree('delete', '/api/v1/workout-lines/70'),
            ],
            { exercices: [SQUAT] },
        )

        expect(copie).toEqual(seance())
    })

    it('lit une charge déjà sérialisée, et passe sur une charge illisible', () => {
        const copie = superposerLaFile(seance(), [
            entree('patch', '/api/v1/sets/11', JSON.stringify({ weight: 70 })),
            entree('patch', '/api/v1/sets/12', '{illisible'),
        ])

        expect(copie.workout_lines[0].sets.map((serie) => serie.weight)).toEqual([70, 85])
    })
})

/*
 * Une séance démarrée sans réseau attend elle-même en file (#2049) : ses
 * lignes la nomment par l'entrée de sa création, `{ enAttenteDe: qS }`, et
 * ses séries la gardent dans leur contexte.
 */
describe('superposer la file à une séance démarrée sans réseau', () => {
    const creationDeSeance = () =>
        entree(
            'post',
            '/api/v1/workouts',
            { started_at: '2026-10-19T08:00:00.000Z' },
            {
                headers: { 'Idempotency-Key': 'cle-de-la-seance' },
            },
        )

    /** Une séance démarrée sans réseau, une ligne, une série : dans l'ordre de la file. */
    const fileDeLaSeance = () => {
        const seanceEnFile = creationDeSeance()
        const ligne = entree('post', '/api/v1/workout-lines', {
            workout_id: { enAttenteDe: seanceEnFile.id },
            exercise_id: 7,
        })
        const serie = creationDeSerie(
            { workout_line_id: { enAttenteDe: ligne.id }, is_completed: true, weight: 60, reps: 8 },
            { contexte: { workout_id: { enAttenteDe: seanceEnFile.id }, exercise_id: 7 } },
        )

        return { seanceEnFile, ligne, serie, entrees: [seanceEnFile, ligne, serie] }
    }

    it('montre la ligne et sa série sur la séance que la page construit de l’entrée', () => {
        const { seanceEnFile, ligne, serie, entrees } = fileDeLaSeance()
        const enAttente = {
            id: identifiantEnFile(seanceEnFile.id),
            idempotency_key: 'cle-de-la-seance',
            workout_lines: [],
        }

        const copie = superposerLaFile(enAttente, entrees, { exercices: [SQUAT] })

        expect(ecran(copie)).toEqual([[`temp-q${ligne.id}`, [`temp-q${serie.id}`]]])
        expect(copie.workout_lines[0].exercise.name).toBe('Squat')
    })

    it('reconnaît la séance de l’entrée à son identifiant, même quand la clé ne se lit pas', () => {
        const { seanceEnFile, ligne, entrees } = fileDeLaSeance()
        const sansCle = [{ ...seanceEnFile, headers: {} }, ...entrees.slice(1)]
        const enAttente = { id: identifiantEnFile(seanceEnFile.id), idempotency_key: null, workout_lines: [] }

        expect(superposerLaFile(enAttente, sansCle).workout_lines.map((rangee) => rangee.id)).toEqual([
            `temp-q${ligne.id}`,
        ])
    })

    it('montre la même ligne, une seule fois, sur la séance du serveur qui porte la clé de la création', () => {
        const { ligne, serie, entrees } = fileDeLaSeance()
        const duServeur = { id: 42, idempotency_key: 'cle-de-la-seance', workout_lines: [] }

        const copie = superposerLaFile(duServeur, entrees, { exercices: [SQUAT] })

        expect(ecran(copie)).toEqual([[`temp-q${ligne.id}`, [`temp-q${serie.id}`]]])
    })

    it('ne la montre ni sur une autre séance, ni sous une autre clé, ni pour une création retirée', () => {
        const { seanceEnFile, entrees } = fileDeLaSeance()

        expect(superposerLaFile(seance(), entrees).workout_lines.map((ligne) => ligne.id)).toEqual([1, 2])
        expect(
            superposerLaFile({ id: 42, idempotency_key: 'une-autre-cle', workout_lines: [] }, entrees).workout_lines,
        ).toEqual([])
        expect(
            superposerLaFile({ id: 42, idempotency_key: 'cle-de-la-seance', workout_lines: [] }, [
                { ...seanceEnFile, aAnnuler: '/api/v1/workouts/__produit__' },
                ...entrees.slice(1),
            ]).workout_lines,
        ).toEqual([])
    })

    it('reconstruit la ligne réelle d’une série dont le contexte nomme la séance en file', () => {
        const seanceEnFile = creationDeSeance()
        const serie = creationDeSerie(
            { workout_line_id: 70, reps: 5 },
            { contexte: { workout_id: { enAttenteDe: seanceEnFile.id }, exercise_id: 7 } },
        )
        const enAttente = {
            id: identifiantEnFile(seanceEnFile.id),
            idempotency_key: 'cle-de-la-seance',
            workout_lines: [],
        }

        expect(ecran(superposerLaFile(enAttente, [seanceEnFile, serie], { exercices: [SQUAT] }))).toEqual([
            [70, [`temp-q${serie.id}`]],
        ])
    })

    /*
     * La ligne d'un modèle lancé sans réseau porte son exercice sur son entrée
     * (`contexte.exercice`, `mettreEnFileLaSeanceDUnModele`) : une séance
     * remontée à froid sans la copie de la bibliothèque ne disait que
     * « Exercice ».
     */
    it('nomme la ligne d’un modèle d’après son entrée quand la bibliothèque ne la connaît pas, la bibliothèque d’abord', () => {
        const seanceEnFile = creationDeSeance()
        const ligne = entree(
            'post',
            '/api/v1/workout-lines',
            { workout_id: { enAttenteDe: seanceEnFile.id }, exercise_id: 9, order: 0 },
            { contexte: { exercice: { id: 9, name: 'Soulevé de terre', type: null } } },
        )
        const enAttente = {
            id: identifiantEnFile(seanceEnFile.id),
            idempotency_key: 'cle-de-la-seance',
            workout_lines: [],
        }

        expect(superposerLaFile(enAttente, [seanceEnFile, ligne]).workout_lines[0].exercise).toEqual({
            id: 9,
            name: 'Soulevé de terre',
            type: 'strength',
        })

        const bibliotheque = [{ id: 9, name: 'Soulevé de terre roumain', type: 'strength', category: 'Dos' }]

        expect(
            superposerLaFile(enAttente, [seanceEnFile, ligne], { exercices: bibliotheque }).workout_lines[0].exercise,
        ).toEqual(bibliotheque[0])
    })

    it('ne compte pas la création d’une séance parmi les sept écritures de la séance', () => {
        const creation = creationDeSeance()

        expect(estUneCreationDeSeance(creation)).toBe(true)
        expect(estUneEcritureDeLaSeance(creation)).toBe(false)
        expect(estUneCreationDeSeance(entree('patch', '/api/v1/workouts/finish', {}))).toBe(false)
        expect(estUneCreationDeSeance(entree('post', '/api/v1/workouts/5/line-order', {}))).toBe(false)
        expect(cleDeLaCreation(creation)).toBe('cle-de-la-seance')
    })
})

describe('l’identifiant d’une rangée superposée', () => {
    it('nomme l’entrée de file qui la crée, et rien d’autre', () => {
        expect(identifiantEnFile('1791833275396f3qnek8gw')).toBe('temp-q1791833275396f3qnek8gw')
        expect(entreeDeLaRangee('temp-q1791833275396f3qnek8gw')).toBe('1791833275396f3qnek8gw')

        // Une rangée ajoutée depuis le montage, une rangée du serveur, un préfixe nu.
        expect(entreeDeLaRangee('temp-3')).toBeNull()
        expect(entreeDeLaRangee(42)).toBeNull()
        expect(entreeDeLaRangee('temp-q')).toBeNull()
        expect(entreeDeLaRangee(undefined)).toBeNull()
    })
})

describe('la séance que garde l’entrée d’historique', () => {
    it('garde les rangées que le serveur connaît, avec les valeurs de l’écran, sans les rangées provisoires', () => {
        const aLEcran = seance()
        aLEcran.workout_lines[0].sets[1].weight = 87.5
        aLEcran.workout_lines[0].sets.push({ id: 'temp-2', _rowKey: 'row-2', weight: 90, reps: 1 })
        aLEcran.workout_lines[0].sets.push({ id: 'temp-qq7', _rowKey: 'temp-qq7', weight: 95, reps: 1 })
        aLEcran.workout_lines.push({ id: 'temp-1', _rowKey: 'row-1', exercise: COURSE, sets: [] })

        const gardee = seanceConnueDuServeur(aLEcran)

        expect(ecran(gardee)).toEqual([
            [1, [11, 12]],
            [2, [21]],
        ])
        expect(gardee.workout_lines[0].sets[1]).toMatchObject({ id: 12, weight: 87.5 })
    })

    /*
     * Gardée telle qu'à l'écran, une valeur refusée après le départ de la
     * page revenait au bouton Avance comme enregistrée, sans marque (#2048).
     */
    it('garde à sa valeur de repli un champ dont l’écriture attend encore, d’une série réelle seulement', () => {
        const aLEcran = seance()
        aLEcran.workout_lines[0].sets[1].weight = 99999
        aLEcran.workout_lines[0].sets[1].is_completed = true
        aLEcran.workout_lines[0].sets[0].reps = 6
        aLEcran.workout_lines[0].sets.push({ id: 'temp-qq7', _rowKey: 'temp-qq7', weight: 95, reps: 1 })

        const gardee = seanceConnueDuServeur(aLEcran, [
            { id: '12', champ: 'weight', valeur: 85 },
            { id: 12, champ: 'is_completed', valeur: false },
            { id: 'temp-qq7', champ: 'weight', valeur: 1 },
            { id: 40, champ: 'weight', valeur: 1 },
        ])

        expect(ecran(gardee)).toEqual([
            [1, [11, 12]],
            [2, [21]],
        ])
        expect(gardee.workout_lines[0].sets[1]).toMatchObject({ weight: 85, is_completed: false })
        // Une valeur sans écriture en attente reste celle de l'écran.
        expect(gardee.workout_lines[0].sets[0].reps).toBe(6)
        expect(aLEcran.workout_lines[0].sets[1]).toMatchObject({ weight: 99999, is_completed: true })
    })

    it('retire les champs de l’écran, dont la clef qu’un montage suivant redonnerait à une autre rangée', () => {
        const aLEcran = seance()
        aLEcran.workout_lines[0]._rowKey = 'row-1'
        aLEcran.workout_lines[0].sets[0]._rowKey = 'row-2'

        const gardee = seanceConnueDuServeur(aLEcran)

        expect(gardee).toEqual(seance())
    })

    it('rend une copie, lignes en tableau, sans toucher à la séance reçue', () => {
        const aLEcran = {
            id: 5,
            workout_lines: { a: { id: 1, exercise: SQUAT, sets: [{ id: 11, _rowKey: 'row-1' }] } },
        }
        const avant = JSON.stringify(aLEcran)

        const gardee = seanceConnueDuServeur(aLEcran)

        expect(JSON.stringify(aLEcran)).toBe(avant)
        expect(gardee.workout_lines).toEqual([{ id: 1, exercise: SQUAT, sets: [{ id: 11 }] }])
    })
})

/*
 * « Terminer » sans réseau (#2049) : la fin est une entrée à part, la dernière
 * de sa séance, que la page montre close à l'heure du geste tant qu'elle
 * attend, et que l'entrée d'historique ne garde pas.
 */
describe('la fin d’une séance en file', () => {
    const fin = (workoutId, endedAt = '2026-10-19T18:42:00.000Z') =>
        entree('patch', '/api/v1/workouts/finish', { workout_id: workoutId, ended_at: endedAt })

    it('clôt une séance oubliée à l’heure choisie (#2319), pas à l’heure du geste', () => {
        const laFin = entree('patch', '/api/v1/workouts/finish', {
            workout_id: 5,
            ended_at: '2026-10-19T18:42:00.000Z',
            fin_choisie: '2026-10-18T09:30:00.000Z',
        })

        const copie = superposerLaFile(seance(), [laFin])

        expect(copie.ended_at).toBe('2026-10-18T09:30:00.000Z')
        expect(copie._finEnAttente).toBe(laFin.id)
    })

    it('clôt la séance qu’elle nomme, à l’heure du geste, et dit quelle entrée l’attend', () => {
        const laFin = fin(5)

        const copie = superposerLaFile(seance(), [creationDeSerie({ workout_line_id: 1, reps: 4 }), laFin])

        expect(copie.ended_at).toBe('2026-10-19T18:42:00.000Z')
        expect(copie._finEnAttente).toBe(laFin.id)
        // Les écritures qui la précèdent se superposent toujours.
        expect(ecran(copie)[0][1]).toHaveLength(3)
    })

    it('ne clôt ni une autre séance, ni une séance que le serveur dit close, qui garde sa première fin', () => {
        expect(superposerLaFile(seance(), [fin(9)])).not.toHaveProperty('_finEnAttente')

        const close = { ...seance(), ended_at: '2026-10-19T17:00:00.000Z' }
        const copie = superposerLaFile(close, [fin(5)])

        expect(copie.ended_at).toBe('2026-10-19T17:00:00.000Z')
        expect(copie).not.toHaveProperty('_finEnAttente')
    })

    it('garde la première de deux fins de la même séance, comme le serveur', () => {
        const premiere = fin(5, '2026-10-19T18:42:00.000Z')

        const copie = superposerLaFile(seance(), [premiere, fin(5, '2026-10-19T18:50:00.000Z')])

        expect(copie).toMatchObject({ ended_at: '2026-10-19T18:42:00.000Z', _finEnAttente: premiere.id })
    })

    it('clôt une séance démarrée sans réseau, nommée par sa création, ou par la clé de celle-ci', () => {
        const creation = entree('post', '/api/v1/workouts', {}, { headers: { 'Idempotency-Key': 'cle-s' } })
        const laFin = fin({ enAttenteDe: creation.id })
        const enAttente = { id: identifiantEnFile(creation.id), idempotency_key: 'cle-s', workout_lines: [] }
        const arriveeAuServeur = { id: 42, idempotency_key: 'cle-s', workout_lines: [] }

        expect(superposerLaFile(enAttente, [creation, laFin])._finEnAttente).toBe(laFin.id)
        expect(superposerLaFile(arriveeAuServeur, [creation, laFin])._finEnAttente).toBe(laFin.id)
        expect(finDeLaSeanceEnFile(arriveeAuServeur, [creation, laFin])).toBe(laFin)
        expect(finDeLaSeanceEnFile({ id: 42, idempotency_key: 'autre' }, [creation, laFin])).toBeUndefined()
    })

    it('n’est ni la création d’une séance, ni l’une des sept écritures de la séance', () => {
        expect(estUneFinDeSeance(fin(5))).toBe(true)
        expect(estUneFinDeSeance(entree('post', '/api/v1/workouts/finish', {}))).toBe(false)
        expect(estUneEcritureDeLaSeance(fin(5))).toBe(false)
        expect(estUneCreationDeSeance(fin(5))).toBe(false)
    })

    it('sort de la séance que garde l’entrée d’historique : le serveur la connaît ouverte', () => {
        const aLEcran = { ...seance(), ended_at: '2026-10-19T18:42:00.000Z', _finEnAttente: 'q9' }
        const close = { ...seance(), ended_at: '2026-10-19T17:00:00.000Z' }

        expect(seanceConnueDuServeur(aLEcran)).toEqual({ ...seance(), ended_at: null })
        expect(seanceConnueDuServeur(close).ended_at).toBe('2026-10-19T17:00:00.000Z')
    })
})

describe('la séance que vise une écriture', () => {
    it('se lit dans la charge, le contexte ou l’adresse, sinon dans la séance que la page suivait', () => {
        expect(seanceDeLEcriture(entree('patch', '/api/v1/workouts/finish', { workout_id: 5 }))).toBe('id:5')
        expect(seanceDeLEcriture(entree('post', '/api/v1/workout-lines', { workout_id: '5' }), '9')).toBe('id:5')
        expect(
            seanceDeLEcriture(
                creationDeSerie({ workout_line_id: 1 }, { contexte: { workout_id: { enAttenteDe: 'qS' } } }),
            ),
        ).toBe('q:qS')
        expect(seanceDeLEcriture(entree('patch', '/api/v1/workouts/5/line-order', { lines: [] }))).toBe('id:5')
        expect(seanceDeLEcriture(entree('patch', '/api/v1/sets/11', { reps: 2 }), '5')).toBe('id:5')
        expect(seanceDeLEcriture(entree('patch', '/api/v1/sets/11', { reps: 2 }), 'temp-qqS')).toBe('q:qS')
    })

    it('ne se lit pas pour une écriture d’ailleurs, une création de séance ou un identifiant provisoire', () => {
        expect(seanceDeLEcriture(entree('patch', '/api/v1/sets/11', { reps: 2 }))).toBeNull()
        expect(seanceDeLEcriture(entree('patch', '/api/v1/sets/11', { reps: 2 }), 'temp-3')).toBeNull()
        expect(seanceDeLEcriture(entree('post', '/api/v1/workouts', {}), '5')).toBeNull()
        expect(seanceDeLEcriture(entree('patch', '/profile/push-preferences', {}), '5')).toBeNull()
    })
})

describe('les cas limites de la file de la séance', () => {
    it('ne reconnaît aucune adresse dans une valeur absente, ni d’écriture dans une entrée sans adresse', () => {
        expect(estUneAdresseDEcritureDeLaSeance(undefined)).toBe(false)
        expect(estUneEcritureDeLaSeance({ method: 'patch' })).toBe(false)
        expect(estUneEcritureDeLaSeance({ url: '/api/v1/sets' })).toBe(false)
        expect(ecran(superposerLaFile(seance(), [{ method: 'patch' }]))).toEqual(ecran(seance()))
    })

    it('ne trouve pas de fin dans une file qui n’est pas une liste, ni quand la charge ou la séance nommée est illisible', () => {
        const fin = (data) => entree('patch', '/api/v1/workouts/finish', data)

        expect(finDeLaSeanceEnFile(seance(), undefined)).toBeUndefined()
        expect(finDeLaSeanceEnFile(seance(), [fin('5')])).toBeUndefined()
        expect(finDeLaSeanceEnFile(seance(), [fin('null')])).toBeUndefined()
        expect(finDeLaSeanceEnFile(seance(), [fin({ workout_id: { autre: 1 } })])).toBeUndefined()
    })

    it('ne repère aucune séance dans un contexte qui ne dit pas laquelle', () => {
        const serie = entree('post', '/api/v1/sets', {}, { contexte: { workout_id: {} } })

        expect(seanceDeLEcriture(serie)).toBeNull()
    })

    it('date la fin sur le geste quand l’écriture ne porte aucune heure', () => {
        const fin = entree('patch', '/api/v1/workouts/finish', { workout_id: 5 })

        expect(superposerLaFile(seance(), [fin]).ended_at).toBe(fin.timestamp)
    })

    it('laisse en l’état un ordre qui n’est pas une liste, et range en dernier ce qu’il ne nomme pas', () => {
        const sansOrdre = superposerLaFile(seance(), [entree('patch', '/api/v1/workouts/5/line-order', {})])

        expect(ecran(sansOrdre).map(([id]) => id)).toEqual([1, 2])

        const partiel = superposerLaFile(seance(), [entree('patch', '/api/v1/workouts/5/line-order', { lines: [2] })])

        expect(ecran(partiel).map(([id]) => id)).toEqual([2, 1])

        const dernier = superposerLaFile(seance(), [entree('patch', '/api/v1/workouts/5/line-order', { lines: [1] })])

        expect(ecran(dernier).map(([id]) => id)).toEqual([1, 2])
    })

    it('ajoute une série à une ligne que la séance reçue rend sans séries', () => {
        const nouvelle = creationDeSerie({ workout_line_id: 1, weight: 90, reps: 1 })
        const sansSeries = { id: 5, workout_lines: [{ id: 1, exercise_id: 7, exercise: SQUAT }] }

        expect(ecran(superposerLaFile(sansSeries, [nouvelle]))).toEqual([[1, [`temp-q${nouvelle.id}`]]])
    })

    it('lit une séance sans lignes, des exercices ou des valeurs de repli qui ne sont pas des listes', () => {
        expect(superposerLaFile({ id: 5 }, [], { exercices: null }).workout_lines).toEqual([])
        expect(seanceConnueDuServeur({ id: 5 }, null).workout_lines).toEqual([])

        const avecSeries = { id: 5, workout_lines: [{ id: 1, sets: [{ id: 2, reps: 5 }] }, { id: 3 }] }

        expect(seanceConnueDuServeur(avecSeries, null).workout_lines).toEqual([
            { id: 1, sets: [{ id: 2, reps: 5 }] },
            { id: 3, sets: [] },
        ])
    })
})
