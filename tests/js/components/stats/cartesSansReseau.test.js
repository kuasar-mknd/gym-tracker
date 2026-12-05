import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { h } from 'vue'

/**
 * Une carte dont la prop différée n'arrive pas faute de réseau montre le
 * créneau `#rescue` de son `<Deferred>`. Le mock le rend à la place du contenu,
 * comme le fait Inertia pour une prop listée dans `rescuedProps`.
 */
vi.mock('@inertiajs/vue3', () => ({
    Link: { name: 'Link', template: '<a><slot /></a>' },
    Deferred: {
        name: 'Deferred',
        props: { data: { type: [String, Array], default: null } },
        setup:
            (props, { slots }) =>
            () =>
                h('div', slots.rescue?.()),
    },
}))

const cartes = {
    BodyFatCard: () => import('@/Components/Stats/BodyFatCard.vue'),
    DurationHistoryCard: () => import('@/Components/Stats/DurationHistoryCard.vue'),
    MonthlyVolumeCard: () => import('@/Components/Stats/MonthlyVolumeCard.vue'),
    MuscleDistributionCard: () => import('@/Components/Stats/MuscleDistributionCard.vue'),
    RegulariteCard: () => import('@/Components/Stats/RegulariteCard.vue'),
    VolumeTrendCard: () => import('@/Components/Stats/VolumeTrendCard.vue'),
    WeightEvolutionCard: () => import('@/Components/Stats/WeightEvolutionCard.vue'),
}

describe('les cartes de statistiques sans réseau', () => {
    it.each(Object.entries(cartes))('%s dit que ses données manquent', async (_nom, charger) => {
        const wrapper = mount((await charger()).default, { global: { mocks: { route: (nom) => `/${nom}` } } })

        expect(wrapper.find('[data-indisponible-hors-ligne]').exists()).toBe(true)
        expect(wrapper.text()).toContain('Indisponible hors ligne')
    })
})
