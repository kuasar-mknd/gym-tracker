import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

/*
 * L'ajout d'une plaque à l'inventaire : le bouton qui ouvre la fenêtre, ses
 * deux champs, « Annuler », et ce que « Créer » envoie puis fait de la page.
 * Le calcul de la barre et la suppression sont dans `plateCalculator.test.js`.
 */
const forms = []

vi.mock('@inertiajs/vue3', async () => {
    const { reactive } = await vi.importActual('vue')

    return {
        Head: { template: '<div />' },
        router: { delete: vi.fn() },
        usePage: () => ({ props: {} }),
        useForm: (data) => {
            const form = reactive({ ...data, processing: false, errors: {}, post: vi.fn(), reset: vi.fn() })

            forms.push(form)

            return form
        },
    }
})

import PlateCalculator from '@/Pages/Tools/PlateCalculator.vue'

beforeAll(() => {
    globalThis.route = (name) => `/${name}`
})

beforeEach(() => {
    forms.length = 0
})

const passesSlot = { template: '<div><slot /></div>' }

/** La fenêtre dit si elle est ouverte, et laisse la page la fermer comme le ferait la vraie. */
const modalStub = {
    props: ['show'],
    emits: ['close'],
    template: '<div dusk="fenetre" :data-ouverte="String(show)"><slot /></div>',
}

const monter = () =>
    mount(PlateCalculator, {
        props: { plates: [{ id: 1, weight: '20', quantity: 4 }] },
        global: {
            mocks: { route: globalThis.route },
            stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot, Modal: modalStub, GlassInput: false },
        },
    })

const bouton = (wrapper, texte) => wrapper.findAll('button').find((candidat) => candidat.text().includes(texte))
const ouverte = (wrapper) => wrapper.get('[dusk="fenetre"]').attributes('data-ouverte')

describe('l’ajout d’une plaque', () => {
    it('ouvre la fenêtre depuis « Ajouter », et la referme par « Annuler »', async () => {
        const wrapper = monter()

        expect(ouverte(wrapper)).toBe('false')

        await bouton(wrapper, 'Ajouter').trigger('click')
        expect(ouverte(wrapper)).toBe('true')

        await bouton(wrapper, 'Annuler').trigger('click')
        expect(ouverte(wrapper)).toBe('false')
    })

    it('se referme quand la fenêtre le demande d’elle-même', async () => {
        const wrapper = monter()

        await bouton(wrapper, 'Ajouter').trigger('click')
        wrapper.getComponent(modalStub).vm.$emit('close')
        await wrapper.vm.$nextTick()

        expect(ouverte(wrapper)).toBe('false')
    })

    it('envoie le poids et la quantité tapés, chacun dans son champ', async () => {
        const wrapper = monter()
        const [plaque] = forms

        await bouton(wrapper, 'Ajouter').trigger('click')
        await wrapper.get('input[placeholder="ex: 20"]').setValue('15')
        await wrapper.get('input[placeholder="ex: 4"]').setValue('6')
        await bouton(wrapper, 'Créer').trigger('click')

        expect(Number(plaque.weight)).toBe(15)
        expect(Number(plaque.quantity)).toBe(6)
        expect(plaque.post).toHaveBeenCalledTimes(1)
        expect(plaque.post.mock.calls[0][0]).toBe('/plates.store')
    })

    it('referme la fenêtre et vide les champs une fois la plaque créée, pas avant', async () => {
        const wrapper = monter()
        const [plaque] = forms

        await bouton(wrapper, 'Ajouter').trigger('click')
        await bouton(wrapper, 'Créer').trigger('click')

        expect(ouverte(wrapper)).toBe('true')
        expect(plaque.reset).not.toHaveBeenCalled()

        plaque.post.mock.calls[0][1].onSuccess()
        await wrapper.vm.$nextTick()

        expect(ouverte(wrapper)).toBe('false')
        expect(plaque.reset).toHaveBeenCalledTimes(1)
    })
})
