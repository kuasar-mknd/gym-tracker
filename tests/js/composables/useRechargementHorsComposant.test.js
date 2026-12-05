import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

const file = vi.hoisted(() => ({ enAttente: 0 }))

vi.mock('@inertiajs/vue3', () => ({ router: { reload: vi.fn() } }))
vi.mock('@/Utils/SyncService', () => ({
    default: {
        identifiantsEnAttente: () => [],
        rejeuxDepuisLaDerniereVisite: 1,
        enAttente: () => file.enAttente,
    },
}))

import { useRechargementApresLeVidage } from '@/composables/useRechargementApresLeVidage'

afterEach(() => {
    file.enAttente = 0
})

describe('useRechargementApresLeVidage hors d’un composant', () => {
    it('n’écoute rien : aucun hook de cycle de vie n’existe pour poser ni retirer les écouteurs', () => {
        const recharger = vi.fn()
        const ajout = vi.spyOn(window, 'addEventListener')

        useRechargementApresLeVidage({ recharger })
        window.dispatchEvent(new CustomEvent('sync:retired'))

        expect(ajout).not.toHaveBeenCalledWith('sync:retired', expect.any(Function))
        expect(recharger).not.toHaveBeenCalled()
        ajout.mockRestore()
    })

    it('recharge en revanche une fois monté, quand la file est vide', () => {
        const recharger = vi.fn()
        const wrapper = mount(
            defineComponent({
                setup() {
                    useRechargementApresLeVidage({ recharger })

                    return () => h('div')
                },
            }),
        )

        expect(recharger).toHaveBeenCalledOnce()
        wrapper.unmount()
    })
})
