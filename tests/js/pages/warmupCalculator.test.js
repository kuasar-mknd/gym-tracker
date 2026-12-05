import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'

const post = vi.fn()
let form

/** La page d'Inertia : rendue par le serveur, ou servie depuis sa copie hors ligne (#2048). */
const pageDInertia = vi.hoisted(() => ({ props: {} }))

vi.mock('@inertiajs/vue3', () => ({
    Head: { template: '<div />' },
    router: { delete: vi.fn() },
    useForm: (data) => {
        form = reactive({ ...data, processing: false, errors: {}, post, reset: vi.fn() })

        return form
    },
    usePage: () => pageDInertia,
}))

import WarmupCalculator from '@/Pages/Tools/WarmupCalculator.vue'
import { passesSlot } from './pageStubs'
import { ID_DE_LA_RAISON_DES_ECRITURES } from '@/composables/useCopieHorsLigne'

beforeAll(() => {
    globalThis.route = (name) => `/${name}`
})

beforeEach(() => {
    vi.clearAllMocks()
    pageDInertia.props = {}
})

const preference = {
    bar_weight: 20,
    rounding_increment: 2.5,
    steps: [
        { percent: 40, reps: 8, label: 'Barre' },
        { percent: 60, reps: 5, label: '' },
    ],
}

// Deep-copied per mount: a shallow spread hands every test the same `steps`
// array, so addStep in one leaks into the next and the failure looks like the
// component's rather than the fixture's.
const mountPage = (overrides = {}) =>
    mount(WarmupCalculator, {
        props: { preference: structuredClone({ ...preference, ...overrides }) },
        global: {
            mocks: { route: globalThis.route },
            stubs: {
                AuthenticatedLayout: passesSlot,
                GlassCard: passesSlot,
            },
        },
    })

const buttonSaying = (wrapper, text) => wrapper.findAll('button').find((button) => button.text().includes(text))

// Un palier d'une seule répétition s'écrivait « 1 répétitions » (#1980).
describe('le compte des répétitions d’un palier', () => {
    it('s’accorde au singulier pour une, au pluriel au-delà', () => {
        const texte = mountPage({
            steps: [
                { percent: 50, reps: 5, label: '' },
                { percent: 90, reps: 1, label: '' },
            ],
        }).text()

        expect(texte).toContain('5 répétitions')
        expect(texte).toContain('1 répétition')
        expect(texte).not.toContain('1 répétitions')
    })
})

describe('editing the warm-up ladder', () => {
    it('adds a step ready to be edited rather than an empty one', async () => {
        const wrapper = mountPage()

        await buttonSaying(wrapper, 'Ajouter un palier').trigger('click')

        expect(form.steps).toHaveLength(3)
        expect(form.steps.at(-1)).toEqual({ percent: 50, reps: 5, label: '' })
    })

    it('refuses to remove the last step', async () => {
        const wrapper = mountPage({ steps: [{ percent: 50, reps: 5, label: '' }] })

        // A ladder with no rungs is not a warm-up, and the page offers no way
        // back from it — the guard is the only thing standing there.
        wrapper.vm.removeStep(0)

        expect(form.steps).toHaveLength(1)
    })

    it('garde la ligne du palier restant quand un autre est retiré', async () => {
        const wrapper = mountPage()
        const champ = (rang) => wrapper.find(`input[aria-label="Répétitions, palier ${rang}"]`).element
        const ligneDuSecond = champ(2)

        wrapper.vm.removeStep(0)
        await nextTick()

        expect(champ(1)).toBe(ligneDuSecond)
    })

    it('removes the step that was asked for, not the last one', () => {
        const wrapper = mountPage()

        wrapper.vm.removeStep(0)

        expect(form.steps).toEqual([{ percent: 60, reps: 5, label: '' }])
    })
})

describe('saving the preferences', () => {
    it('shows what the server objected to', async () => {
        const wrapper = mountPage()

        await buttonSaying(wrapper, 'Enregistrer').trigger('click')
        post.mock.calls[0][1].onError({ 'steps.0.percent': 'Le pourcentage ne peut dépasser 100.' })
        await wrapper.vm.$nextTick()

        // The server validates every step. This handler used to be an onSuccess
        // holding a comment and nothing else, so a rejected ladder looked
        // exactly like a saved one.
        expect(wrapper.find('[dusk="warmup-save-error"]').text()).toBe('Le pourcentage ne peut dépasser 100.')
    })

    it('still says something when the rejection carries no message', async () => {
        const wrapper = mountPage()

        await buttonSaying(wrapper, 'Enregistrer').trigger('click')
        post.mock.calls[0][1].onError({})
        await wrapper.vm.$nextTick()

        expect(wrapper.find('[dusk="warmup-save-error"]').text()).toContain('a échoué')
    })

    it('clears the previous complaint before trying again', async () => {
        const wrapper = mountPage()

        await buttonSaying(wrapper, 'Enregistrer').trigger('click')
        post.mock.calls[0][1].onError({ bar_weight: 'Trop lourd.' })
        await wrapper.vm.$nextTick()

        await buttonSaying(wrapper, 'Enregistrer').trigger('click')
        await wrapper.vm.$nextTick()

        // Leaving the old error under a fresh attempt reads as a new refusal.
        expect(wrapper.find('[dusk="warmup-save-error"]').exists()).toBe(false)
    })
})

/*
 * Sur une copie hors ligne, les paliers ne s'enregistrent pas (#2048, partie
 * E) : « Enregistrer » le dit d'avance. Le calcul, lui, se fait.
 */
describe('sur une copie hors ligne', () => {
    it('n’enregistre pas les paliers, et dit pourquoi', async () => {
        pageDInertia.props = { horsLigne: { copieDu: Date.now(), raison: 'reseau', datesDesProps: {} } }
        const wrapper = mountPage()
        const bouton = buttonSaying(wrapper, 'Enregistrer')

        expect(bouton.attributes('disabled')).toBeDefined()
        expect(bouton.attributes('aria-describedby')).toBe(ID_DE_LA_RAISON_DES_ECRITURES)

        await bouton.trigger('click')

        expect(post).not.toHaveBeenCalled()
        expect(buttonSaying(wrapper, 'Ajouter').attributes('disabled')).toBeUndefined()
    })

    it('les enregistre depuis une page que le serveur a rendue', () => {
        const bouton = buttonSaying(mountPage(), 'Enregistrer')

        expect(bouton.attributes('disabled')).toBeUndefined()
        expect(bouton.attributes('aria-describedby')).toBeUndefined()
    })
})

describe('la saisie des paliers et des poids', () => {
    it('range chaque chiffre tapé dans le palier et le champ qu’il nomme', async () => {
        const wrapper = mountPage()

        await wrapper.get('input[aria-label="Pourcentage, palier 2"]').setValue('65')
        await wrapper.get('input[aria-label="Répétitions, palier 2"]').setValue('4')
        await wrapper.get('input[aria-label="Label, palier 2"]').setValue('Presque')

        expect(form.steps[1]).toEqual({ percent: 65, reps: 4, label: 'Presque' })
        expect(form.steps[0]).toEqual({ percent: 40, reps: 8, label: 'Barre' })
    })

    it('range le poids de la barre et le poids de travail dans leur champ', async () => {
        const wrapper = mountPage()

        await wrapper.get('#warmup-bar-weight').setValue('15')
        await wrapper.get('#warmup-target-weight').setValue('140')

        expect(form.bar_weight).toBe(15)
        expect(wrapper.vm.targetWeight).toBe(140)
    })

    it('retire le palier dont la corbeille est touchée', async () => {
        const wrapper = mountPage()

        await wrapper.get('button[aria-label="Supprimer le palier 1"]').trigger('click')

        expect(form.steps).toEqual([{ percent: 60, reps: 5, label: '' }])
    })

    it('change l’arrondi sur la valeur touchée', async () => {
        const wrapper = mountPage()
        const choix = wrapper.get('[role="group"][aria-label="Arrondi"]').findAll('button')

        await choix.at(-1).trigger('click')

        expect(form.rounding_increment).toBe(5)
    })

    it('part d’une échelle vide quand le compte n’a gardé aucun palier', () => {
        mountPage({ steps: null })

        expect(form.steps).toEqual([])
    })
})
