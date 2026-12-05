import { describe, it, expect, vi, beforeEach } from 'vitest'
import { annuler, valider } from '@/Utils/suppressionAnnulable'
import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'

const sync = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), estEnFile: vi.fn(), modifierEnFile: vi.fn() }))
vi.mock('@/Utils/SyncService', () => ({ default: sync }))

import { useAjoutEtRetraitDeSerie } from '@/composables/useAjoutEtRetraitDeSerie'
import { createWriteQueue } from '@/Utils/writeOrdering'
import { PendingIds } from '@/Utils/pendingIds'

const reponse = (data) => ({ data: { data } })

const BORNES = { weight: 100000, reps: 999, distance_km: 1000, duration_seconds: 86400 }

const monter = ({ bornesDUneSerie = null, exercice = { id: 7, type: 'strength' }, lignesDeLaSeance } = {}) => {
    const ligne = {
        id: 1,
        _rowKey: 'row-1',
        exercise_id: 7,
        exercise: exercice,
        sets: [],
        recommended_values: null,
    }
    const localWorkout = ref({ id: 5, workout_lines: lignesDeLaSeance === undefined ? [ligne] : lignesDeLaSeance })
    const pendingIds = new PendingIds()
    const fieldWrites = createWriteQueue()
    const oublierLesRafales = vi.fn()
    const deleteSet = vi.fn(() => Promise.resolve())
    const reportSyncFailure = vi.fn()
    const markUnsynced = vi.fn()
    const clearUnsynced = vi.fn()
    let compteur = 0

    const series = useAjoutEtRetraitDeSerie({
        localWorkout,
        pendingIds,
        queuedLineIds: new Set(),
        nouvelIdTemporaire: () => `temp-${++compteur}`,
        newRowKey: () => `row-${10 + compteur}`,
        rowKey: (rangee) => rangee._rowKey ?? rangee.id,
        fieldWrites,
        deleteSet,
        oublierLesRafales,
        oublierLaSerie: vi.fn(),
        markUnsynced,
        clearUnsynced,
        reportSyncFailure,
        bornesDUneSerie,
    })

    return {
        series,
        ligne: () => localWorkout.value.workout_lines[0],
        remplacerLaLigne: (nouvelle) => {
            localWorkout.value.workout_lines = [nouvelle]
        },
        oublierLesRafales,
        deleteSet,
        reportSyncFailure,
        markUnsynced,
        clearUnsynced,
        pendingIds,
    }
}

beforeEach(() => {
    vi.clearAllMocks()
    globalThis.route = (nom, params = {}) => `/${nom}/${Object.values(params).join('/')}`
})

describe('l’ajout et le retrait d’une série', () => {
    it('fait attendre le second ajout derrière le premier, sauf si la ligne a été oubliée', async () => {
        const { series, ligne } = monter()
        let premiereCreation
        sync.post.mockImplementationOnce(
            () =>
                new Promise((r) => {
                    premiereCreation = r
                }),
        )
        sync.post.mockResolvedValue(reponse({ id: 22, created_at: 'c', updated_at: 'u', personal_record: null }))

        series.addSet(1)
        series.addSet(1)
        await flushPromises()
        expect(sync.post).toHaveBeenCalledTimes(1)

        series.oublierLesEcrituresDeLaLigne(ligne())
        series.addSet(1)
        await flushPromises()
        expect(sync.post).toHaveBeenCalledTimes(2)

        premiereCreation(reponse({ id: 21, created_at: 'c', updated_at: 'u', personal_record: null }))
        await flushPromises()
        expect(sync.post).toHaveBeenCalledTimes(3)
        expect(ligne().sets.map((s) => s.id)).toEqual([21, 22, 22])
    })

    it('retire la série en oubliant ses rafales et sa file, et la remet à sa place si le serveur refuse', async () => {
        const { series, ligne, oublierLesRafales, deleteSet } = monter()
        ligne().sets = [{ id: 31 }, { id: 32 }, { id: 33 }]
        deleteSet.mockRejectedValueOnce({ isOffline: false })

        series.removeSet(32)

        valider()
        expect(ligne().sets.map((s) => s.id)).toEqual([31, 33])
        expect(oublierLesRafales).toHaveBeenCalledWith(32)

        await flushPromises()
        expect(ligne().sets.map((s) => s.id)).toEqual([31, 32, 33])

        deleteSet.mockRejectedValueOnce({ isOffline: true })
        series.removeSet(33)
        valider()
        await flushPromises()
        expect(ligne().sets.map((s) => s.id)).toEqual([31, 32])
    })

    /*
     * Deux retraits en vol, refusés dans l'ordre de leur départ : remise à son
     * indice de départ, la seconde passait devant la première (#2077).
     */
    it('remet chaque série à sa place exacte quand deux retraits sont refusés l’un après l’autre', async () => {
        const { series, ligne, deleteSet } = monter()
        ligne().sets = [{ id: 31 }, { id: 32 }, { id: 33 }, { id: 34 }]
        const refus = []
        deleteSet.mockImplementation(() => new Promise((_resoudre, rejeter) => refus.push(rejeter)))

        series.removeSet(32)

        valider()
        series.removeSet(33)
        valider()
        expect(ligne().sets.map((s) => s.id)).toEqual([31, 34])

        refus[0]({ isOffline: false })
        await flushPromises()
        refus[1]({ isOffline: false })
        await flushPromises()

        expect(ligne().sets.map((s) => s.id)).toEqual([31, 32, 33, 34])
    })

    /*
     * Une réponse du serveur reconstruit les lignes (`fusionnerLaSeance`) :
     * la série refusée revient dans la ligne affichée, pas dans l'ancienne, et
     * une seule fois si la séance rendue la porte déjà.
     */
    it('remet la série dans la ligne affichée, même reconstruite depuis le retrait', async () => {
        const { series, ligne, deleteSet, remplacerLaLigne } = monter()
        ligne().sets = [{ id: 31 }, { id: 32 }, { id: 33 }]
        let refuser
        deleteSet.mockImplementation(() => new Promise((_resoudre, rejeter) => (refuser = rejeter)))

        series.removeSet(32)

        valider()
        remplacerLaLigne({ ...ligne(), sets: [{ id: 31 }, { id: 33 }] })
        refuser({ isOffline: false })
        await flushPromises()

        expect(ligne().sets.map((s) => s.id)).toEqual([31, 32, 33])
    })

    /*
     * Une série enregistrée avant les plafonds d'une série peut les dépasser.
     * Recopiée telle quelle, chaque ajout était refusé, et l'exercice ne
     * pouvait plus recevoir de série.
     */
    it('ramène sous les plafonds la dernière série qu’elle recopie', async () => {
        const { series, ligne } = monter({ bornesDUneSerie: BORNES })
        ligne().sets = [{ id: 40, weight: 150000, reps: 1500, is_completed: true }]
        sync.post.mockResolvedValue(reponse({ id: 41, created_at: 'c', updated_at: 'u', personal_record: null }))

        series.addSet(1)
        await flushPromises()

        expect(sync.post).toHaveBeenCalledWith(
            expect.any(String),
            {
                workout_line_id: 1,
                is_completed: false,
                weight: 100000,
                reps: 999,
            },
            { ajusterPar: expect.any(Function), contexte: { workout_id: 5, exercise_id: 7 } },
        )
        expect(ligne().sets.at(-1)).toMatchObject({ id: 41, weight: 100000, reps: 999 })
        expect(ligne().sets[0]).toMatchObject({ weight: 150000, reps: 1500 })
    })

    it('ramène sous les plafonds la recommandation qu’elle reprend, et laisse une valeur dans les bornes telle quelle', async () => {
        const { series, ligne } = monter({ bornesDUneSerie: BORNES })
        ligne().recommended_values = { weight: 62.5, reps: 1500, distance_km: 0, duration_seconds: 30 }
        sync.post.mockResolvedValue(reponse({ id: 42, created_at: 'c', updated_at: 'u', personal_record: null }))

        series.addSet(1)
        await flushPromises()

        expect(sync.post).toHaveBeenCalledWith(
            expect.any(String),
            {
                workout_line_id: 1,
                is_completed: false,
                weight: 62.5,
                reps: 999,
            },
            { ajusterPar: expect.any(Function), contexte: { workout_id: 5, exercise_id: 7 } },
        )
    })

    it('cite la raison d’un refus qui nomme un champ, au lieu d’inviter à réessayer', async () => {
        const { series, ligne, reportSyncFailure } = monter()
        sync.post.mockRejectedValueOnce({
            isOffline: false,
            response: { status: 422, data: { errors: { reps: ['Une série compte au plus 999 répétitions.'] } } },
        })

        series.addSet(1)
        await flushPromises()

        expect(ligne().sets).toEqual([])
        expect(reportSyncFailure).toHaveBeenCalledWith(
            'La série n’a pas pu être ajoutée. Une série compte au plus 999 répétitions.',
        )

        sync.post.mockRejectedValueOnce({ isOffline: false, response: { status: 422, data: {} } })
        series.addSet(1)
        await flushPromises()

        expect(reportSyncFailure).toHaveBeenLastCalledWith('La série n’a pas pu être ajoutée. Réessaie.')
    })
})

describe('les cas limites de l’ajout et du retrait d’une série', () => {
    const creee = (id) => reponse({ id, created_at: 'c', updated_at: 'u', personal_record: null })

    it('donne la paire de la force à un exercice d’un type inconnu', async () => {
        const { series } = monter({ exercice: { id: 7, type: 'inconnu' } })
        sync.post.mockResolvedValue(creee(41))

        series.addSet(1)
        await flushPromises()

        expect(sync.post.mock.calls[0][1]).toEqual({ workout_line_id: 1, is_completed: false, weight: 0, reps: 10 })
    })

    it('ramène à zéro la valeur négative qu’elle recopie', async () => {
        const { series, ligne } = monter({ bornesDUneSerie: BORNES })
        ligne().sets = [{ id: 40, weight: -5, reps: 3, is_completed: true }]
        sync.post.mockResolvedValue(creee(41))

        series.addSet(1)
        await flushPromises()

        expect(sync.post.mock.calls[0][1]).toMatchObject({ weight: 0, reps: 3 })
    })

    it('garde la saisie par défaut d’un champ que la recommandation arrivée avec la ligne ne propose pas', async () => {
        const { series, ligne } = monter()
        sync.post.mockResolvedValue(creee(41))

        series.addSet(1)
        ligne().recommended_values = { weight: 62.5 }
        await flushPromises()

        expect(ligne().sets[0]).toMatchObject({ id: 41, weight: 62.5, reps: 10 })
    })

    it('dit le refus d’une création même quand la rangée a déjà quitté la ligne', async () => {
        const { series, ligne, reportSyncFailure } = monter()
        sync.post.mockRejectedValue({ isOffline: false })

        series.addSet(1)
        ligne().sets = []
        await flushPromises()

        expect(ligne().sets).toEqual([])
        expect(reportSyncFailure).toHaveBeenCalledTimes(1)
    })

    it('ne retire rien pour une série que la séance n’a pas', () => {
        const { series, ligne, deleteSet } = monter()
        ligne().sets = [{ id: 31 }]

        series.removeSet(999)
        valider()

        expect(ligne().sets).toHaveLength(1)
        expect(deleteSet).not.toHaveBeenCalled()
    })

    it('remet la série dans la ligne d’origine quand la séance a remplacé cette ligne par une autre clé', async () => {
        const { series, ligne, deleteSet, remplacerLaLigne } = monter()
        const origine = ligne()
        origine.sets = [{ id: 31 }, { id: 32 }]
        let refuser
        deleteSet.mockImplementation(() => new Promise((_ok, ko) => (refuser = ko)))

        series.removeSet(32)
        valider()
        remplacerLaLigne({ id: 1, _rowKey: 'autre', sets: [] })
        refuser({ isOffline: false })
        await flushPromises()

        expect(origine.sets.map((s) => s.id)).toEqual([31, 32])
    })

    it('se monte sur une séance dont les lignes ne sont pas une liste', () => {
        const { series } = monter({ lignesDeLaSeance: null })

        expect(series.addSet).toBeTypeOf('function')
    })
})

describe('une série créée en file, rejouée avec un rattrapage', () => {
    const rejouer = (detail) => window.dispatchEvent(new CustomEvent('sync:replayed', { detail }))
    const serveur = { id: 50, created_at: 'c', updated_at: 'u', personal_record: null }

    const enFile = async () => {
        const page = monter()
        sync.post.mockRejectedValueOnce({ isOffline: true, queueId: 'q1' })
        page.series.addSet(1)
        await flushPromises()

        return page
    }

    it('garde la série non enregistrée tant que le rattrapage attend, puis la libère quand il aboutit', async () => {
        sync.estEnFile.mockReturnValue(true)
        const { clearUnsynced, markUnsynced } = await enFile()

        rejouer({ queueId: 'q1', data: serveur, envoye: {}, ajustement: 'qA' })
        await flushPromises()

        expect(markUnsynced).toHaveBeenCalledWith(50)
        expect(clearUnsynced).not.toHaveBeenCalledWith(50)

        rejouer({ queueId: 'qA', data: { id: 50 } })
        await flushPromises()

        expect(clearUnsynced).toHaveBeenCalledWith(50)
    })

    it('laisse la série marquée quand le rattrapage est refusé', async () => {
        sync.estEnFile.mockReturnValue(true)
        const { clearUnsynced } = await enFile()

        rejouer({ queueId: 'q1', data: serveur, envoye: {}, ajustement: 'qA' })
        await flushPromises()
        window.dispatchEvent(new CustomEvent('sync:failed', { detail: { queueId: 'qA' } }))
        await flushPromises()

        expect(clearUnsynced).not.toHaveBeenCalledWith(50)
    })

    it('ne marque rien quand le rattrapage n’est plus en file', async () => {
        sync.estEnFile.mockReturnValue(false)
        const { markUnsynced } = await enFile()
        markUnsynced.mockClear()

        rejouer({ queueId: 'q1', data: serveur, envoye: {}, ajustement: 'qA' })
        await flushPromises()

        expect(markUnsynced).not.toHaveBeenCalled()
    })

    it('rétablit par défaut, sans rien faire, la coche d’une série supprimée puis rendue', async () => {
        sync.modifierEnFile.mockReturnValue(false)
        const { series, ligne, pendingIds } = monter()
        ligne().sets = [{ id: 'temp-9', is_completed: true }]
        pendingIds.noterEnFile('temp-9', 'qS')

        series.removeSet('temp-9')
        annuler()
        await flushPromises()

        expect(ligne().sets.map((s) => s.id)).toEqual(['temp-9'])
    })
})
