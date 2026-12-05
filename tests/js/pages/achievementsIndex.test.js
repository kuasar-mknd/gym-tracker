import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@inertiajs/vue3', () => ({
    Head: { template: '<div />' },
    Link: { template: '<a><slot /></a>' },
}))

import { passesSlot, layoutStub, layoutSansEnTeteDePage } from './pageStubs'

import AchievementsIndex from '@/Pages/Achievements/Index.vue'

/**
 * The three categories the seeder actually assigns. The page's filter bar has
 * to cover them or a badge becomes unreachable from anything but "Tous".
 *
 * `unlocked_at` takes the form the server sends, ISO 8601 in UTC
 * (AchievementControllerTest, #2082).
 */
const badges = [
    {
        id: 1,
        category: 'consistency',
        name: 'Régulier',
        description: 'Sept jours de suite',
        icon: '🔥',
        is_unlocked: true,
        unlocked_at: '2026-05-23T12:00:00.000000Z',
    },
    {
        id: 2,
        category: 'strength',
        name: 'Force brute',
        description: 'Cent kilos au développé',
        icon: '💪',
        is_unlocked: false,
        unlocked_at: null,
    },
    {
        id: 3,
        category: 'volume',
        name: 'Tonnage',
        description: 'Dix tonnes soulevées',
        icon: '🏋️',
        is_unlocked: false,
        unlocked_at: null,
    },
]

const mountPage = (props = {}) =>
    mount(AchievementsIndex, {
        props: { achievements: badges, summary: { unlocked: 1, total: 3 }, ...props },
        global: {
            stubs: { AuthenticatedLayout: layoutStub, GlassCard: passesSlot },
        },
    })

const filterBy = async (wrapper, label) => {
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === label)

    expect(button, `no "${label}" filter on the page`).toBeTruthy()
    await button.trigger('click')
}

describe('Achievements/Index', () => {
    it('counts the badges won against the badges there are', () => {
        const wrapper = mountPage({ summary: { unlocked: 4, total: 8 } })

        expect(wrapper.text()).toContain('4 / 8')
    })

    /**
     * Le compte ne vivait que dans l'en-tête de page, que le layout cache
     * sous 1 024 px : une tablette debout et un téléphone ne le voyaient
     * nulle part (#2057).
     */
    it('compte les badges sans l’en-tête de page, sur une tablette debout comme sur un téléphone', () => {
        const wrapper = mount(AchievementsIndex, {
            props: { achievements: badges, summary: { unlocked: 4, total: 8 } },
            global: {
                stubs: { AuthenticatedLayout: layoutSansEnTeteDePage, GlassCard: passesSlot },
            },
        })

        expect(wrapper.text()).toMatch(/4 \/ 8\s+débloqués/)
    })

    it('shows every badge until a category is chosen', () => {
        const wrapper = mountPage()

        expect(wrapper.text()).toContain('Régulier')
        expect(wrapper.text()).toContain('Force brute')
        expect(wrapper.text()).toContain('Tonnage')
    })

    it.each([
        ['Constance', 'Régulier', ['Force brute', 'Tonnage']],
        ['Force', 'Force brute', ['Régulier', 'Tonnage']],
        ['Volume', 'Tonnage', ['Régulier', 'Force brute']],
    ])('narrows to %s', async (label, kept, dropped) => {
        const wrapper = mountPage()

        await filterBy(wrapper, label)

        expect(wrapper.text()).toContain(kept)
        dropped.forEach((name) => expect(wrapper.text()).not.toContain(name))
    })

    it('goes back to the whole list on "Tous"', async () => {
        const wrapper = mountPage()

        await filterBy(wrapper, 'Force')
        await filterBy(wrapper, 'Tous')

        expect(wrapper.text()).toContain('Régulier')
        expect(wrapper.text()).toContain('Tonnage')
    })

    /**
     * An empty grid on a filter looks like a loading page. The copy is what
     * tells the user the category is real and simply has nothing in it yet.
     */
    it('says the category is empty rather than showing a blank grid', async () => {
        const wrapper = mountPage({
            achievements: badges.filter((badge) => badge.category !== 'volume'),
        })

        await filterBy(wrapper, 'Volume')

        expect(wrapper.text()).toContain('Aucun badge dans cette catégorie')
    })

    it('keeps the empty-state copy away from a category that has badges', async () => {
        const wrapper = mountPage()

        await filterBy(wrapper, 'Volume')

        expect(wrapper.text()).not.toContain('Aucun badge dans cette catégorie')
    })

    it('dates a won badge the French way round', () => {
        const wrapper = mountPage()

        // 23/05, not 05/23: the day comes first everywhere this app is read.
        expect(wrapper.text()).toContain('Débloqué le 23/05/2026')
    })

    /**
     * La date passe par `dateCourte()`, qui rend une chaîne vide pour une date
     * illisible : `toLocaleDateString` y écrivait « Invalid Date », dans la
     * carte comme dans l'infobulle (#2082).
     */
    it('tait une date de déblocage illisible plutôt que d’écrire « Invalid Date »', () => {
        const wrapper = mountPage({
            achievements: [{ ...badges[0], unlocked_at: 'pas une date' }],
            summary: { unlocked: 1, total: 1 },
        })

        expect(wrapper.text()).not.toContain('Invalid Date')
        expect(wrapper.text()).not.toContain('Débloqué le')
        expect(wrapper.text()).toContain('Régulier')
    })

    it('ne date pas un badge gagné dont le serveur ne donne pas le jour', () => {
        const wrapper = mountPage({
            achievements: [{ ...badges[0], unlocked_at: null }],
            summary: { unlocked: 1, total: 1 },
        })

        expect(wrapper.text()).not.toContain('Débloqué le')
        expect(wrapper.text()).not.toContain('1970')
        expect(wrapper.text()).toContain('Régulier')
    })

    /**
     * `unlocked_at` is null on a badge still to be won; running that through
     * `new Date(null).toLocaleDateString()` prints 01/01/1970 as an unlock date.
     */
    it('puts no unlock date on a badge that is still locked', () => {
        const wrapper = mountPage({ achievements: [badges[1]], summary: { unlocked: 0, total: 1 } })

        expect(wrapper.text()).not.toContain('Débloqué le')
    })

    /**
     * Sans souris, rien ne montre l'infobulle du survol : sur un écran tactile,
     * la date du déblocage ne se voyait nulle part, et la carte coupait le nom
     * et la description que seule l'infobulle écrivait en entier (#2082).
     */
    describe('sans souris', () => {
        const carteDuBadgeGagne = () => mountPage().findAll('.group.relative')[0].element
        const horsDeLInfobulle = (carte, selecteur) =>
            [...carte.querySelectorAll(selecteur)].filter((element) => element.closest('[aria-hidden="true"]') === null)

        it('écrit la date du déblocage dans la carte, hors de l’infobulle', () => {
            const dates = horsDeLInfobulle(carteDuBadgeGagne(), 'p').filter((paragraphe) =>
                paragraphe.textContent.includes('Débloqué le'),
            )

            expect(dates.map((paragraphe) => paragraphe.textContent.trim())).toEqual(['Débloqué le 23/05/2026'])
        })

        it('ne coupe le nom et la description que sous une souris', () => {
            const carte = carteDuBadgeGagne()
            const [nom] = horsDeLInfobulle(carte, 'h3')
            const description = horsDeLInfobulle(carte, 'p').find((paragraphe) =>
                paragraphe.textContent.includes('Sept jours de suite'),
            )

            expect(
                [nom, description].flatMap((element) =>
                    [...element.classList].filter((classe) => classe.includes('line-clamp')),
                ),
            ).toEqual(['souris:line-clamp-1', 'souris:line-clamp-2'])
        })

        it('tait l’infobulle, qui redit ce que la carte écrit', () => {
            const infobulles = [...carteDuBadgeGagne().querySelectorAll('.pointer-events-none')]

            expect(infobulles).toHaveLength(1)
            expect(infobulles[0].getAttribute('aria-hidden')).toBe('true')
            expect(infobulles[0].textContent).toContain('Débloqué le 23/05/2026')
        })
    })

    it('greys a locked badge out and leaves a won one in colour', () => {
        const wrapper = mountPage()

        const cards = wrapper.findAll('.group.relative')

        expect(cards).toHaveLength(3)
        expect(cards[0].html()).not.toContain('grayscale')
        expect(cards[1].html()).toContain('grayscale')
    })
})
