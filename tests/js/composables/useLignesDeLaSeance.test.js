import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

const sync = vi.hoisted(() => ({ post: vi.fn(), delete: vi.fn(), retirerDeLaFile: vi.fn(), mettreEnFile: vi.fn() }))
vi.mock('@/Utils/SyncService', () => ({ default: sync }))

import { useLignesDeLaSeance } from '@/composables/useLignesDeLaSeance'
import { PendingIds } from '@/Utils/pendingIds'

const reponse = (data) => ({ data: { data } })

const monter = ({ lignes = [], idDeLaSeance = 5 } = {}) => {
    const pendingIds = new PendingIds()
    const queuedLineIds = new Set()
    const oublierLesEcrituresDeLaLigne = vi.fn()
    const reportSyncFailure = vi.fn()
    let compteur = 0
    let lignesRef
    let showAddExercise
    let composable

    const composant = defineComponent({
        setup() {
            const localWorkout = ref({ id: idDeLaSeance, workout_lines: lignes })
            lignesRef = localWorkout
            showAddExercise = ref(true)

            composable = useLignesDeLaSeance({
                localWorkout,
                pendingIds,
                queuedLineIds,
                nouvelIdTemporaire: () => `temp-${++compteur}`,
                newRowKey: () => `row-${compteur}`,
                localExercises: ref([{ id: 3, name: 'Squat', type: 'strength' }]),
                showAddExercise,
                oublierLesEcrituresDeLaLigne,
                reportSyncFailure,
            })

            return () => h('div')
        },
    })

    const wrapper = mount(composant)

    return {
        wrapper,
        lignes: () => lignesRef.value.workout_lines,
        remplacerLesLignes: (lignes) => {
            lignesRef.value.workout_lines = lignes
        },
        showAddExercise: () => showAddExercise.value,
        pendingIds,
        queuedLineIds,
        oublierLesEcrituresDeLaLigne,
        reportSyncFailure,
        ...composable,
    }
}

const ligneDeSquat = () => ({ id: 10, exercise: { id: 3, name: 'Squat' }, sets: [] })

beforeEach(() => {
    vi.clearAllMocks()
    globalThis.route = (nom, params = {}) => `/${nom}/${Object.values(params).join('/')}`
})

describe('ajouter un exercice', () => {
    it('pose la ligne tout de suite, ferme le choix, puis prend ce que le serveur rend sans changer d’objet', async () => {
        sync.post.mockResolvedValue(
            reponse({ id: 7, order: 0, notes: null, recommended_values: { weight: 60 }, sets: [] }),
        )
        const page = monter()

        page.addExercise(3)
        const ligne = page.lignes()[0]
        expect(ligne).toMatchObject({ id: 'temp-1', _rowKey: 'row-1', exercise: { name: 'Squat' }, sets: [] })
        expect(page.showAddExercise()).toBe(false)

        await flushPromises()

        expect(sync.post).toHaveBeenCalledWith('/api.v1.workout-lines.store/', { workout_id: 5, exercise_id: 3 })
        expect(page.lignes()[0]).toBe(ligne)
        expect(ligne).toMatchObject({ id: 7, _rowKey: 'row-1', recommended_values: { weight: 60 } })
        await expect(page.pendingIds.resolve('temp-1')).resolves.toBe(7)
    })

    it('retire la ligne et le dit quand le serveur refuse', async () => {
        sync.post.mockRejectedValue({ isOffline: false })
        const page = monter()

        page.addExercise(3)
        await flushPromises()

        expect(page.lignes()).toEqual([])
        expect(page.reportSyncFailure).toHaveBeenCalledWith('L’exercice n’a pas pu être ajouté à la séance. Réessaie.')
    })

    it('garde une ligne partie dans la file, et lui donne son identifiant quand la file rejoue', async () => {
        sync.post.mockRejectedValue({ isOffline: true, queueId: 'q1' })
        const page = monter()

        page.addExercise(3)
        await flushPromises()

        expect(page.lignes()).toHaveLength(1)
        expect(page.queuedLineIds.has('temp-1')).toBe(true)

        const resolution = page.pendingIds.resolve('temp-1')
        window.dispatchEvent(new CustomEvent('sync:replayed', { detail: { queueId: 'autre', data: { id: 99 } } }))
        window.dispatchEvent(new CustomEvent('sync:replayed', { detail: { queueId: 'q1', data: { id: 8 } } }))

        await expect(resolution).resolves.toBe(8)
    })

    it('n’écoute plus la file une fois la page quittée', async () => {
        sync.post.mockRejectedValue({ isOffline: true, queueId: 'q1' })
        const retire = vi.spyOn(window, 'removeEventListener')
        const page = monter()

        page.addExercise(3)
        await flushPromises()
        page.wrapper.unmount()

        expect(retire).toHaveBeenCalledWith('sync:replayed', expect.any(Function))
        retire.mockRestore()
    })
})

describe('retirer un exercice', () => {
    it('pose la question d’abord, et ne retire rien tant qu’elle est ouverte', async () => {
        const page = monter({ lignes: [ligneDeSquat()] })

        page.removeLine(10)

        expect(page.retraitDemande.value).toBe(true)
        expect(page.titreDuRetrait.value).toBe('Supprimer Squat ?')
        expect(page.lignes()).toHaveLength(1)

        page.annulerLeRetrait()
        expect(page.retraitDemande.value).toBe(false)
        expect(sync.delete).not.toHaveBeenCalled()
    })

    it('retire la ligne sur-le-champ une fois confirmé, oublie ses écritures et prévient le serveur', async () => {
        sync.delete.mockResolvedValue({})
        const page = monter({ lignes: [ligneDeSquat()] })

        page.removeLine(10)
        page.confirmerLeRetrait()

        expect(page.retraitDemande.value).toBe(false)
        expect(page.lignes()).toEqual([])
        expect(page.oublierLesEcrituresDeLaLigne).toHaveBeenCalledWith(expect.objectContaining({ id: 10 }))

        await flushPromises()
        expect(sync.delete).toHaveBeenCalledWith('/api.v1.workout-lines.destroy/10')
    })

    it('la remet à sa place quand le serveur refuse, la laisse partie quand la file l’a prise', async () => {
        sync.delete.mockRejectedValueOnce({ isOffline: false })
        const page = monter({ lignes: [{ id: 9, exercise: { name: 'Fentes' }, sets: [] }, ligneDeSquat()] })

        page.removeLine(10)
        page.confirmerLeRetrait()
        await flushPromises()

        expect(page.lignes().map((l) => l.id)).toEqual([9, 10])
        expect(page.reportSyncFailure).toHaveBeenCalledWith('L’exercice n’a pas pu être retiré de la séance. Réessaie.')

        sync.delete.mockRejectedValueOnce({ isOffline: true })
        page.removeLine(10)
        page.confirmerLeRetrait()
        await flushPromises()

        expect(page.lignes().map((l) => l.id)).toEqual([9])
    })

    /*
     * Deux retraits en vol, refusés dans l'ordre de leur départ : remise à son
     * indice de départ, la seconde passait devant la première (#2077).
     */
    it('remet chaque ligne à sa place exacte quand deux retraits sont refusés l’un après l’autre', async () => {
        const refus = []
        sync.delete.mockImplementation(() => new Promise((_resoudre, rejeter) => refus.push(rejeter)))
        const page = monter({
            lignes: [9, 10, 11, 12].map((id) => ({ id, exercise: { name: `Exercice ${id}` }, sets: [] })),
        })

        page.removeLine(10)
        page.confirmerLeRetrait()
        page.removeLine(11)
        page.confirmerLeRetrait()
        await flushPromises()
        expect(page.lignes().map((l) => l.id)).toEqual([9, 12])

        refus[0]({ isOffline: false })
        await flushPromises()
        refus[1]({ isOffline: false })
        await flushPromises()

        expect(page.lignes().map((l) => l.id)).toEqual([9, 10, 11, 12])
    })

    it('ne remet pas une ligne que la séance du serveur a déjà rendue', async () => {
        let refuser
        sync.delete.mockImplementation(() => new Promise((_resoudre, rejeter) => (refuser = rejeter)))
        const page = monter({ lignes: [{ id: 9, exercise: { name: 'Fentes' }, sets: [] }, ligneDeSquat()] })

        page.removeLine(10)
        page.confirmerLeRetrait()
        await flushPromises()

        // Une réponse du serveur, pendant le retrait, rend la séance qu'il tient encore.
        page.remplacerLesLignes([{ id: 9, exercise: { name: 'Fentes' }, sets: [] }, ligneDeSquat()])
        refuser({ isOffline: false })
        await flushPromises()

        expect(page.lignes().map((l) => l.id)).toEqual([9, 10])
    })

    it('n’envoie rien pour une ligne que le serveur n’a jamais reçue', async () => {
        const page = monter({ lignes: [{ id: 'temp-4', exercise: { name: 'Squat' }, sets: [] }] })
        page.pendingIds.track('temp-4', Promise.resolve(null))

        page.removeLine('temp-4')
        page.confirmerLeRetrait()
        await flushPromises()

        expect(page.lignes()).toEqual([])
        expect(sync.delete).not.toHaveBeenCalled()
        expect(page.pendingIds.isPending('temp-4')).toBe(false)
    })

    /**
     * Une ligne dont la création attend encore en file n'a rien à supprimer sur
     * le serveur : elle sort de la file, avec les séries qui la nomment (#1962).
     */
    it('sort de la file une ligne qui n’y a jamais quitté son entrée, sans rien envoyer', async () => {
        sync.post.mockRejectedValue({ isOffline: true, queueId: 'q1' })
        sync.retirerDeLaFile.mockImplementation((queueId) => {
            window.dispatchEvent(new CustomEvent('sync:retired', { detail: { queueIds: [queueId] } }))

            return true
        })
        const page = monter()
        page.addExercise(3)
        await flushPromises()

        page.removeLine('temp-1')
        page.confirmerLeRetrait()
        await flushPromises()

        expect(sync.retirerDeLaFile).toHaveBeenCalledWith('q1', { annulerPar: expect.any(Function) })
        expect(sync.delete).not.toHaveBeenCalled()
        expect(page.lignes()).toEqual([])

        // Tentée sans réponse, la file la garde et supprime au vidage ce qu'elle a produit (#1960).
        const { annulerPar } = sync.retirerDeLaFile.mock.calls[0][1]
        expect(annulerPar(70)).toBe('/api.v1.workout-lines.destroy/70')
        expect(page.pendingIds.isPending('temp-1')).toBe(false)
    })

    it('prend la ligne que le serveur a créée quand la file la rejoue, sans changer d’objet', async () => {
        sync.post.mockRejectedValue({ isOffline: true, queueId: 'q1' })
        const page = monter()
        page.addExercise(3)
        const ligne = page.lignes()[0]
        await flushPromises()

        window.dispatchEvent(
            new CustomEvent('sync:replayed', {
                detail: { queueId: 'q1', data: { id: 8, order: 0, recommended_values: { reps: 5 }, sets: [] } },
            }),
        )
        await flushPromises()

        expect(page.lignes()[0]).toBe(ligne)
        expect(ligne).toMatchObject({ id: 8, _rowKey: 'row-1', recommended_values: { reps: 5 } })
    })
})

describe('ajouter un exercice sous une séance démarrée sans réseau', () => {
    const MESSAGE = 'L’exercice n’a pas pu être ajouté à la séance. Réessaie.'

    it('renonce à la ligne quand la séance n’a aucune création en file à laquelle se ranger', async () => {
        const page = monter({ idDeLaSeance: 'temp-s' })

        page.addExercise(3)
        await flushPromises()

        expect(page.lignes()).toEqual([])
        expect(page.reportSyncFailure).toHaveBeenCalledWith(MESSAGE)
        expect(sync.post).not.toHaveBeenCalled()
    })

    it('envoie la création comme sous toute séance une fois celle-ci rejouée, sous son identifiant réel', async () => {
        sync.post.mockResolvedValue(reponse({ id: 7, order: 0, notes: null, recommended_values: null, sets: [] }))
        const page = monter({ idDeLaSeance: 'temp-s' })
        page.pendingIds.track('temp-s', Promise.resolve(42))

        page.addExercise(3)
        await flushPromises()

        expect(sync.post).toHaveBeenCalledWith('/api.v1.workout-lines.store/', { workout_id: 42, exercise_id: 3 })
        expect(page.lignes()[0].id).toBe(7)
    })

    it('range la ligne derrière la création de la séance quand celle-ci attend en file', async () => {
        sync.mettreEnFile.mockReturnValue('q-ligne')
        const page = monter({ idDeLaSeance: 'temp-s' })
        page.pendingIds.track('temp-s', new Promise(() => {}))
        page.pendingIds.noterEnFile('temp-s', 'q-seance')

        page.addExercise(3)
        await flushPromises()

        expect(sync.mettreEnFile).toHaveBeenCalledWith({
            method: 'post',
            url: '/api.v1.workout-lines.store/',
            data: { workout_id: { enAttenteDe: 'q-seance' }, exercise_id: 3 },
        })
        expect(page.lignes()).toHaveLength(1)
        expect(page.queuedLineIds.has('temp-1')).toBe(true)
    })

    it('renonce à la ligne quand la file refuse de la ranger', async () => {
        sync.mettreEnFile.mockReturnValue(null)
        const page = monter({ idDeLaSeance: 'temp-s' })
        page.pendingIds.track('temp-s', new Promise(() => {}))
        page.pendingIds.noterEnFile('temp-s', 'q-seance')

        page.addExercise(3)
        await flushPromises()

        expect(page.lignes()).toEqual([])
        expect(page.reportSyncFailure).toHaveBeenCalledWith(MESSAGE)
    })
})

describe('les cas où la ligne a déjà quitté l’écran', () => {
    it('rend l’identifiant réel d’une ligne créée alors qu’elle n’est plus à l’écran', async () => {
        sync.post.mockResolvedValue(reponse({ id: 7, order: 0, notes: null, recommended_values: null, sets: [] }))
        const page = monter()

        page.addExercise(3)
        page.remplacerLesLignes([])
        await flushPromises()

        expect(page.lignes()).toEqual([])
        await expect(page.pendingIds.resolve('temp-1')).resolves.toBe(7)
    })

    it('dit le refus d’une création même quand la ligne n’est plus à l’écran', async () => {
        sync.post.mockRejectedValue({ isOffline: false })
        const page = monter()

        page.addExercise(3)
        page.remplacerLesLignes([])
        await flushPromises()

        expect(page.lignes()).toEqual([])
        expect(page.reportSyncFailure).toHaveBeenCalledTimes(1)
    })

    it('ne pose aucune question pour une ligne que la séance n’a pas', () => {
        const page = monter({ lignes: [ligneDeSquat()] })

        page.removeLine(999)

        expect(page.retraitDemande.value).toBe(false)
    })

    it('se monte sur une séance dont les lignes ne sont pas une liste', () => {
        const page = monter({ lignes: null })

        expect(page.lignes()).toBeNull()
    })
})
