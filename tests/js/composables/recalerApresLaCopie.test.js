import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { mount } from '@vue/test-utils'

const inertia = vi.hoisted(() => ({ page: null }))

vi.mock('@inertiajs/vue3', () => ({ usePage: () => inertia.page }))

import { recalerApresLaCopie } from '@/composables/useCopieHorsLigne'
import { MARQUE_D_UNE_COPIE } from '@/Utils/copiesServies'

/*
 * Un formulaire rempli depuis les props d'une copie hors ligne se recale quand
 * la marque part (#2048, partie E) : ce que la personne n'a pas touché reprend
 * la valeur du serveur, ce qu'elle a changé reste tel qu'elle le voit.
 */
const MARQUE = { copieDu: 1, raison: 'reseau', datesDesProps: {} }

/** Un formulaire d'Inertia réduit à ce que le recalage lit et écrit. */
const unFormulaire = (valeurs) => {
    const formulaire = reactive({ ...valeurs })

    formulaire.defaults = vi.fn()
    formulaire.reset = vi.fn((...champs) => champs.forEach((champ) => (formulaire[champ] = 'remis')))

    return formulaire
}

const monter = ({ copie, valeursDesProps, formulaire }) => {
    inertia.page = reactive({ props: copie ? { [MARQUE_D_UNE_COPIE]: MARQUE } : {} })

    mount(
        defineComponent({
            setup() {
                recalerApresLaCopie(formulaire, valeursDesProps)

                return () => h('div')
            },
        }),
    )

    return inertia.page
}

describe('recalerApresLaCopie', () => {
    it('ne touche à rien quand la page devient une copie : seul le départ de la marque recale', async () => {
        const formulaire = unFormulaire({ nom: 'Sprint' })
        const page = monter({ copie: false, valeursDesProps: () => ({ nom: 'Sprint' }), formulaire })

        page.props[MARQUE_D_UNE_COPIE] = MARQUE
        await nextTick()
        await nextTick()

        expect(formulaire.defaults).not.toHaveBeenCalled()
        expect(formulaire.reset).not.toHaveBeenCalled()
    })

    it('remet les champs inchangés à la valeur du serveur, et garde ceux que la personne a changés', async () => {
        let serveur = { nom: 'Sprint', tours: 3 }
        const formulaire = unFormulaire({ nom: 'Sprint', tours: 3 })
        const page = monter({ copie: true, valeursDesProps: () => serveur, formulaire })

        formulaire.tours = 8
        serveur = { nom: 'Sprint du serveur', tours: 4 }
        delete page.props[MARQUE_D_UNE_COPIE]
        await nextTick()
        await nextTick()

        expect(formulaire.defaults).toHaveBeenCalledWith({ nom: 'Sprint du serveur', tours: 4 })
        expect(formulaire.reset).toHaveBeenCalledWith('nom')
        expect(formulaire.tours).toBe(8)
    })

    it('ne remet aucun champ quand la personne les a tous changés', async () => {
        let serveur = { nom: 'Sprint' }
        const formulaire = unFormulaire({ nom: 'Sprint' })
        const page = monter({ copie: true, valeursDesProps: () => serveur, formulaire })

        formulaire.nom = 'À moi'
        serveur = { nom: 'Sprint du serveur' }
        delete page.props[MARQUE_D_UNE_COPIE]
        await nextTick()
        await nextTick()

        expect(formulaire.defaults).toHaveBeenCalledWith({ nom: 'Sprint du serveur' })
        expect(formulaire.reset).not.toHaveBeenCalled()
        expect(formulaire.nom).toBe('À moi')
    })
})
