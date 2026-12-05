import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('@inertiajs/vue3', () => ({ Head: { template: '<div />' } }))

import Raccourcis from '@/Pages/Raccourcis.vue'
import { passesSlot } from './pageStubs'

/*
 * La touche de commande se lit sur la machine : ⌘ sur Apple, Ctrl ailleurs, et
 * Ctrl quand le navigateur ne dit pas sa plateforme.
 */
const monter = async (plateforme) => {
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue(plateforme)

    const wrapper = mount(Raccourcis, { global: { stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot } } })
    await nextTick()

    return wrapper
}

const touchesDe = (wrapper, quoi) =>
    wrapper
        .findAll('li')
        .find((ligne) => ligne.text().includes(quoi))
        .findAll('kbd')
        .map((touche) => touche.text())

afterEach(() => {
    vi.restoreAllMocks()
})

describe('la page Raccourcis', () => {
    it.each(['MacIntel', 'iPhone', 'iPad'])('écrit ⌘ sur %s', async (plateforme) => {
        const wrapper = await monter(plateforme)

        expect(touchesDe(wrapper, 'Aller au champ de recherche')).toEqual(['⌘', 'K'])
        expect(touchesDe(wrapper, 'Ajouter une série')).toEqual(['⌘', 'Entrée'])
    })

    it('écrit Ctrl sur une autre machine', async () => {
        const wrapper = await monter('Linux x86_64')

        expect(touchesDe(wrapper, 'Aller au champ de recherche')).toEqual(['Ctrl', 'K'])
    })

    it('écrit Ctrl quand le navigateur ne dit pas sa plateforme', async () => {
        const wrapper = await monter(undefined)

        expect(touchesDe(wrapper, 'Aller au champ de recherche')).toEqual(['Ctrl', 'K'])
    })

    it('laisse les autres touches telles quelles, et dit où les raccourcis n’agissent pas', async () => {
        const wrapper = await monter('Linux')

        expect(touchesDe(wrapper, 'Ouvrir cette page')).toEqual(['?'])
        expect(touchesDe(wrapper, 'Vider la recherche')).toEqual(['Échap'])
        expect(wrapper.text()).toContain('pendant que tu écris dans un champ')
    })
})
