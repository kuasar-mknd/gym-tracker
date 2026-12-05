import { beforeEach, describe, expect, it, vi } from 'vitest'

const visite = vi.hoisted(() => ({ delete: vi.fn(), page: { props: {} } }))

vi.mock('@inertiajs/vue3', async (importOriginal) => ({
    ...(await importOriginal()),
    router: { delete: visite.delete },
    usePage: () => visite.page,
}))

import { SEANCE_PLUS_VIDE, useAbandonDeLaSeance } from '@/composables/useAbandonDeLaSeance'

globalThis.route = (nom, parametres) => `/${nom}/${parametres?.workout ?? ''}`

beforeEach(() => {
    visite.delete.mockReset()
    visite.page.props = {}
})

describe('useAbandonDeLaSeance', () => {
    it('tient la séance pour vide quand l’appelant ne dit rien, et la supprime une fois confirmé', async () => {
        const { demander, confirmer, enCours } = useAbandonDeLaSeance()

        demander(7)
        confirmer()
        await vi.waitFor(() => expect(visite.delete).toHaveBeenCalledTimes(1))

        expect(visite.delete.mock.calls[0][0]).toBe('/workouts.destroy/7')
        expect(enCours.value).toBe(true)
    })

    it('crée le message d’erreur de la page quand elle n’en porte pas encore, puis garde la séance', async () => {
        const { demander, confirmer, enCours } = useAbandonDeLaSeance(() => false)

        expect(visite.page.props.flash).toBeUndefined()

        demander(7)
        confirmer()
        await vi.waitFor(() => expect(visite.page.props.flash?.error).toBe(SEANCE_PLUS_VIDE))

        expect(visite.delete).not.toHaveBeenCalled()
        expect(enCours.value).toBe(false)
    })
})
