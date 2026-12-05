import { describe, it, expect, vi, beforeAll, beforeEach, onTestFinished } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { simulerUnSystemeEnAnglais } from '../utils/systemeEnAnglais'
import { poserLeFuseau } from '../utils/fuseauDeLAppareil'

const formPost = vi.fn()
const succes = { differe: false, rappel: null }
const routerDelete = vi.fn()
/** Les prop différées ne sont pas venues, faute de réseau : `<Deferred>` montre son créneau `#rescue`. */
const sansReseau = vi.hoisted(() => ({ value: false }))

vi.mock('@inertiajs/vue3', async () => {
    const { reactive } = await vi.importActual('vue')

    return {
        Head: { template: '<div />' },
        Link: { template: '<a :href="href"><slot /></a>', props: ['href'] },
        // Inertia swaps the fallback for the real slot once the deferred prop
        // lands. Rendering both at once lets one mount cover the two branches,
        // and proves the placeholder markup survives having no data at all.
        Deferred: {
            setup: () => ({ rescued: () => sansReseau.value }),
            template:
                '<div><slot v-if="rescued()" name="rescue" /><template v-else><slot name="fallback" /><slot /></template></div>',
        },
        router: { delete: (...args) => routerDelete(...args) },
        /**
         * The real form is reactive: the pages read `form.part` back out of it
         * to highlight a chip. A plain object would leave every computed and
         * every class binding frozen on its first value.
         */
        useForm: (fields) => {
            const initial = { ...fields }
            const form = reactive({
                ...fields,
                errors: {},
                processing: false,
                post: (url, options = {}) => {
                    formPost(url, Object.fromEntries(Object.keys(initial).map((name) => [name, form[name]])))
                    if (succes.differe) {
                        succes.rappel = options.onSuccess

                        return
                    }

                    options.onSuccess?.()
                },
                // Inertia's reset() puts back the fields it is named, or every
                // field when it is named none. A page that resets too much is
                // the bug these tests are watching for, so the mock has to be
                // able to reproduce it.
                reset: (...names) => {
                    const targets = names.length > 0 ? names : Object.keys(initial)

                    targets.forEach((name) => {
                        form[name] = initial[name]
                    })
                },
            })

            return form
        },
    }
})

// Stand-ins for the three charts, which arrive through defineAsyncComponent.
// What matters here is the series each one is handed, not how a canvas draws it.
// `__esModule` is what defineAsyncComponent reads to know it was handed a
// module rather than a component; without it the namespace itself is mounted.
vi.mock('@/Components/Stats/WeightHistoryChart.vue', () => ({
    __esModule: true,
    default: { props: ['data'], template: '<div class="weight-chart" />' },
}))
vi.mock('@/Components/Stats/BodyFatLineChart.vue', () => ({
    __esModule: true,
    default: { props: ['data'], template: '<div class="body-fat-chart" />' },
}))
vi.mock('@/Components/Stats/BodyPartDiffChart.vue', () => ({
    __esModule: true,
    default: { props: ['data'], template: '<div class="part-diff-chart" />' },
}))

import WeightHistoryChart from '@/Components/Stats/WeightHistoryChart.vue'
import BodyFatLineChart from '@/Components/Stats/BodyFatLineChart.vue'
import BodyPartDiffChart from '@/Components/Stats/BodyPartDiffChart.vue'
import MeasurementsIndex from '@/Pages/Measurements/Index.vue'
import GlassStat from '@/Components/UI/GlassStat.vue'
import BodyPartsIndex from '@/Pages/Measurements/Parts/Index.vue'

/** La valeur que la carte de chiffre reçoit pour ce libellé. */
const statistique = (wrapper, libelle) =>
    wrapper
        .findAllComponents(GlassStat)
        .find((carte) => carte.props('libelle') === libelle)
        ?.props('valeur')

beforeAll(() => {
    globalThis.route = (name, params) => {
        if (name === 'body-measurements.destroy') return `/body-measurements/${params.body_measurement}`
        if (name === 'body-parts.show') return `/body-parts/${encodeURIComponent(params.part)}`

        return `/${name}`
    }
})

const passesSlot = { template: '<div><slot /></div>' }

const stubs = {
    // The layout renders its named slots too, so the "add" button that opens
    // the form is reachable from a test the way it is for the user.
    AuthenticatedLayout: { template: '<div><slot name="header-actions" /><slot name="header" /><slot /></div>' },
    GlassCard: passesSlot,
    GlassButton: { template: '<button><slot /></button>' },
    GlassInput: passesSlot,
    GlassSelect: passesSlot,
    GlassSkeleton: { template: '<div />' },
}

const mountPage = async (page, props) => {
    const wrapper = mount(page, {
        props: structuredClone(props),
        global: {
            // The Parts template calls route() straight from a :href, so it has
            // to resolve through the component instance, not just on globalThis.
            mocks: { route: globalThis.route },
            directives: { press: {} },
            stubs,
        },
    })

    await flushPromises()

    return wrapper
}

/** Clicks a button by the label the user reads on it. */
/**
 * Le texte qu'un humain LIT dans un élément.
 *
 * `wrapper.text()` rend tout, y compris les ligatures Material portées par un
 * `aria-hidden`. Un bouton « Ajouter » précédé de l'icône `add` s'y lit donc
 * « add Ajouter », et un test qui compare au libellé échoue sur un bouton
 * parfaitement correct — ce qui fait douter du code plutôt que du test.
 *
 * Un lecteur d'écran ignore ces nœuds ; ce comparateur les ignore aussi.
 */
const texteVisible = (candidat) => {
    const copie = candidat.element.cloneNode(true)

    copie.querySelectorAll('[aria-hidden="true"]').forEach((noeud) => noeud.remove())

    return (copie.textContent ?? '').trim()
}

const click = async (wrapper, label) => {
    const button = wrapper.findAll('button').find((candidate) => texteVisible(candidate) === label)

    expect(button, `no button labelled "${label}"`).toBeTruthy()

    await button.trigger('click')
}

const occurrences = (wrapper, needle) => wrapper.text().split(needle).length - 1

beforeEach(() => {
    formPost.mockReset()
    sansReseau.value = false
    succes.differe = false
    succes.rappel = null
    routerDelete.mockReset()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
})

/** The controller sends the history newest first (`orderBy('measured_at', 'desc')`). */
const MEASUREMENTS = [
    { id: 3, weight: '74.50', body_fat: null, measured_at: '2026-08-12T00:00:00.000000Z', notes: null },
    { id: 2, weight: '76.00', body_fat: '18.40', measured_at: '2026-08-05T00:00:00.000000Z', notes: 'Matin, à jeun' },
    { id: 1, weight: '77.20', body_fat: '19.10', measured_at: '2026-07-29T00:00:00.000000Z', notes: null },
]

/**
 * getBodyProgressOverview sends both series oldest first, and leaves the days
 * with no body fat out of the second one — so the two are not the same length.
 */
const BODY_STATS = {
    weightHistory: [
        { date: '29/07', full_date: '2026-07-29', weight: 77.2 },
        { date: '05/08', full_date: '2026-08-05', weight: 76 },
        { date: '12/08', full_date: '2026-08-12', weight: 74.5 },
    ],
    bodyFatHistory: [
        { date: '29/07', full_date: '2026-07-29', body_fat: 19.1 },
        { date: '05/08', full_date: '2026-08-05', body_fat: 18.4 },
    ],
}

/**
 * The three tiles at the top are the only figures on this page the server does
 * not send ready-made: the page picks them out of the history itself. Everything
 * the user reads about their progress at a glance rests on those four computeds.
 */
describe('Measurements/Index headline figures', () => {
    it('reads the current weight off the top of the list, which is the newest entry', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.vm.latestWeight).toBe('74.50')
    })

    it('compares the last two weigh-ins in that order, so losing weight reads as a minus', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.vm.previousWeight).toBe('76.00')
        expect(wrapper.vm.weightDiff).toBe(-1.5)
        // Green is the whole point of the tile: it says the trend is the one wanted.
        expect(statistique(wrapper, 'Évolution')).toBe('-1,5')
    })

    it('signs a gain, since "1.5" on its own reads like a loss', async () => {
        const gaining = [MEASUREMENTS[1], MEASUREMENTS[0], MEASUREMENTS[2]]

        const wrapper = await mountPage(MeasurementsIndex, { measurements: gaining })

        expect(statistique(wrapper, 'Évolution')).toBe('+1,5')
    })

    it('has nothing to compare after a first weigh-in, and says so instead of showing a zero', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: [MEASUREMENTS[0]] })

        expect(wrapper.vm.previousWeight).toBeNull()
        expect(wrapper.vm.weightDiff).toBeNull()
        // The weight tile is filled; the trend and the body fat are not.
        expect(occurrences(wrapper, '—')).toBe(2)
    })

    it('reads a weight that did not move as a zero, not as a missing comparison', async () => {
        const stable = [MEASUREMENTS[0], { ...MEASUREMENTS[1], weight: MEASUREMENTS[0].weight }]

        const wrapper = await mountPage(MeasurementsIndex, { measurements: stable })

        expect(wrapper.vm.weightDiff).toBe(0)
        expect(statistique(wrapper, 'Évolution')).toBe('0')
        const carte = wrapper.findAllComponents(GlassStat).find((c) => c.props('libelle') === 'Évolution')
        expect(carte.props('unite')).toBe('kg')
        expect(carte.props('tendance')).toEqual({ texte: 'depuis la dernière pesée', sens: 'stable' })
    })

    it.each([
        ['74.54', '74.50'],
        ['74.46', '74.50'],
    ])(
        'lit comme stable un écart sous 0,05 kg (%s contre %s), sans signe ni flèche que l’écran ne montre pas',
        async (dernier, precedent) => {
            const presqueStable = [
                { ...MEASUREMENTS[0], weight: dernier },
                { ...MEASUREMENTS[1], weight: precedent },
            ]

            const wrapper = await mountPage(MeasurementsIndex, { measurements: presqueStable })

            expect(wrapper.vm.weightDiff).toBe(0)
            expect(statistique(wrapper, 'Évolution')).toBe('0')
            const carte = wrapper.findAllComponents(GlassStat).find((c) => c.props('libelle') === 'Évolution')
            expect(carte.props('tendance').sens).toBe('stable')
        },
    )

    it('arrondit l’écart à la décimale lue, et garde le sens d’un écart qui s’y lit encore', async () => {
        const wrapper = await mountPage(MeasurementsIndex, {
            measurements: [
                { ...MEASUREMENTS[0], weight: '74.56' },
                { ...MEASUREMENTS[1], weight: '74.50' },
            ],
        })

        expect(wrapper.vm.weightDiff).toBe(0.1)
        expect(statistique(wrapper, 'Évolution')).toBe('+0,1')
        const carte = wrapper.findAllComponents(GlassStat).find((c) => c.props('libelle') === 'Évolution')
        expect(carte.props('tendance').sens).toBe('hausse')
    })

    it('arrondit une perte et un gain de même taille à la même valeur, une moitié exacte comprise', async () => {
        const perte = await mountPage(MeasurementsIndex, {
            measurements: [
                { ...MEASUREMENTS[0], weight: '80.00' },
                { ...MEASUREMENTS[1], weight: '80.25' },
            ],
        })
        const gain = await mountPage(MeasurementsIndex, {
            measurements: [
                { ...MEASUREMENTS[0], weight: '80.25' },
                { ...MEASUREMENTS[1], weight: '80.00' },
            ],
        })

        expect(perte.vm.weightDiff).toBe(-0.3)
        expect(gain.vm.weightDiff).toBe(0.3)
    })

    it('falls back to the last day body fat was measured, because most weigh-ins skip it', async () => {
        // The newest entry has no body_fat: reading measurements[0] blindly
        // would blank a figure the user did record a week ago.
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.vm.latestBodyFat).toBe('18.40')
    })

    it('shows a dash when body fat was never recorded at all', async () => {
        const noBodyFat = MEASUREMENTS.map((measurement) => ({ ...measurement, body_fat: null }))

        const wrapper = await mountPage(MeasurementsIndex, { measurements: noBodyFat })

        expect(wrapper.vm.latestBodyFat).toBeNull()
    })

    it('opens on three dashes and an empty history rather than crashing on a first visit', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: [] })

        expect(wrapper.vm.latestWeight).toBeNull()
        expect(wrapper.vm.latestBodyFat).toBeNull()
        expect(occurrences(wrapper, '—')).toBe(3)
        expect(wrapper.text()).toContain('Aucune mesure')
    })
})

/**
 * bodyStats is deferred, so the page renders at least once with no series at
 * all, then twice more as the two charts fill. Each of those states has to hold.
 */
describe('Measurements/Index charts', () => {
    it('gives each chart its own series, so kilos are never drawn as percentages', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS, bodyStats: BODY_STATS })

        expect(wrapper.findComponent(WeightHistoryChart).props('data')).toEqual(BODY_STATS.weightHistory)
        expect(wrapper.findComponent(BodyFatLineChart).props('data')).toEqual(BODY_STATS.bodyFatHistory)
    })

    it('hands the points over oldest first, the order the line is drawn in', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS, bodyStats: BODY_STATS })

        expect(
            wrapper
                .findComponent(WeightHistoryChart)
                .props('data')
                .map((point) => point.full_date),
        ).toEqual(['2026-07-29', '2026-08-05', '2026-08-12'])
    })

    it('says a series is empty instead of drawing an axis with no line on it', async () => {
        // Weight is always recorded, body fat rarely: this is the everyday shape.
        const wrapper = await mountPage(MeasurementsIndex, {
            measurements: MEASUREMENTS,
            bodyStats: { weightHistory: BODY_STATS.weightHistory, bodyFatHistory: [] },
        })

        expect(wrapper.findComponent(WeightHistoryChart).exists()).toBe(true)
        expect(wrapper.findComponent(BodyFatLineChart).exists()).toBe(false)
        expect(occurrences(wrapper, 'Aucune donnée')).toBe(1)
    })

    it('ne trace pas une courbe d’un seul point : il invite à une deuxième pesée', async () => {
        const wrapper = await mountPage(MeasurementsIndex, {
            measurements: MEASUREMENTS,
            bodyStats: { weightHistory: [BODY_STATS.weightHistory[0]], bodyFatHistory: [] },
        })

        expect(wrapper.findComponent(WeightHistoryChart).exists()).toBe(false)
        expect(occurrences(wrapper, 'Ajoute une deuxième pesée pour voir l’évolution'.replace('’', "'"))).toBe(1)
        expect(occurrences(wrapper, 'Aucune donnée')).toBe(1)
    })

    it('dit « Indisponible hors ligne » à la place des deux cartes quand les statistiques manquent sans réseau', async () => {
        sansReseau.value = true
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.find('[data-indisponible-hors-ligne]').exists()).toBe(true)
        expect(wrapper.text()).not.toContain('Évolution poids')
    })

    it('holds both cards while the deferred stats are still on their way', async () => {
        // No bodyStats prop at all: the page falls back to two empty series.
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.findComponent(WeightHistoryChart).exists()).toBe(false)
        expect(wrapper.findComponent(BodyFatLineChart).exists()).toBe(false)
        expect(occurrences(wrapper, 'Aucune donnée')).toBe(2)
    })
})

describe('Measurements/Index add form', () => {
    it('stays folded away until it is asked for', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(wrapper.find('form').exists()).toBe(false)

        await click(wrapper, 'Ajouter')

        expect(wrapper.find('form').exists()).toBe(true)
    })

    /**
     * Seeded from `new Date().toISOString()` the field offers the *UTC* day,
     * which is already tomorrow for the whole evening anywhere behind
     * Greenwich — and the entry is then filed on a day the user has not lived.
     *
     * The clock is pinned to an instant where the two answers differ, and the
     * expected value is a literal: asserting against the helper the page itself
     * calls would hold whatever that helper does, bug included.
     */
    it('opens on the day the user is living, not on the UTC one', async () => {
        // 02:00 UTC on the 13th is still 19:00 on the 12th in Los Angeles.
        const instant = new Date('2026-08-13T02:00:00Z')
        onTestFinished(poserLeFuseau('America/Los_Angeles', 420, instant))
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(instant)

        try {
            const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

            expect(wrapper.vm.form.measured_at).toBe('2026-08-12')
        } finally {
            vi.useRealTimers()
        }
    })

    it('sends what was typed to the measurements endpoint', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await click(wrapper, 'Ajouter')
        Object.assign(wrapper.vm.form, {
            weight: '74.1',
            body_fat: '17.9',
            measured_at: '2026-08-01',
            notes: 'Après la séance',
        })
        await wrapper.find('form').trigger('submit')

        expect(formPost).toHaveBeenCalledWith('/body-measurements.store', {
            weight: '74.1',
            body_fat: '17.9',
            measured_at: '2026-08-01',
            notes: 'Après la séance',
        })
    })

    it('clears the figures but keeps the date, so a second entry that day needs only a weight', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await click(wrapper, 'Ajouter')
        Object.assign(wrapper.vm.form, {
            weight: '74.1',
            body_fat: '17.9',
            measured_at: '2026-08-01',
            notes: 'Après la séance',
        })
        await wrapper.find('form').trigger('submit')

        expect(wrapper.vm.form.weight).toBe('')
        expect(wrapper.vm.form.body_fat).toBe('')
        expect(wrapper.vm.form.notes).toBe('')
        // Resetting this one too would silently send the user back to today,
        // which is why the date typed above is deliberately not today's.
        expect(wrapper.vm.form.measured_at).toBe('2026-08-01')
    })

    it('lays its three fields out in one column on a phone, and in three from the small breakpoint', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await click(wrapper, 'Ajouter')

        const grille = wrapper.find('form > div')
        expect(grille.classes()).toEqual(expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-3']))
        expect(grille.classes()).not.toContain('grid-cols-3')
    })

    describe("quand elle s'ouvre", () => {
        const monterAvecLesVraisChamps = async (measurements) => {
            const defiler = vi.fn()
            Element.prototype.scrollIntoView = defiler
            onTestFinished(() => delete Element.prototype.scrollIntoView)

            const wrapper = mount(MeasurementsIndex, {
                props: structuredClone({ measurements }),
                attachTo: document.body,
                global: {
                    mocks: { route: globalThis.route },
                    directives: { press: {} },
                    stubs: { ...stubs, GlassInput: false },
                },
            })
            onTestFinished(() => wrapper.unmount())
            await flushPromises()

            return { wrapper, defiler }
        }

        it('défile jusqu’au formulaire et donne le focus au poids, depuis le « + » de l’en-tête', async () => {
            const { wrapper, defiler } = await monterAvecLesVraisChamps(MEASUREMENTS)

            await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
            await flushPromises()

            expect(defiler).toHaveBeenCalledTimes(1)
            expect(defiler.mock.contexts[0]).toBe(wrapper.find('form').element)
            expect(document.activeElement).toBe(wrapper.find('input[type="number"]').element)
        })

        it('rend le focus au bouton qui l’a ouverte une fois enregistrée', async () => {
            const { wrapper } = await monterAvecLesVraisChamps(MEASUREMENTS)

            await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
            await flushPromises()
            await wrapper.find('form').trigger('submit')
            await flushPromises()

            expect(wrapper.find('form').exists()).toBe(false)
            expect(document.activeElement).toBe(wrapper.get('button[aria-label="Ajouter une mesure"]').element)
        })

        it('envoie ce qui est tapé dans chacun des quatre champs, un par un', async () => {
            const { wrapper } = await monterAvecLesVraisChamps(MEASUREMENTS)

            await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
            await flushPromises()

            const [poids, gras] = wrapper.findAll('input[type="number"]')
            await poids.setValue('74.1')
            await gras.setValue('17.9')
            await wrapper.get('input[type="date"]').setValue('2026-08-01')
            await wrapper.get('input[type="text"]').setValue('Après la séance')
            await wrapper.find('form').trigger('submit')

            expect(formPost).toHaveBeenCalledWith('/body-measurements.store', {
                weight: '74.1',
                body_fat: '17.9',
                measured_at: '2026-08-01',
                notes: 'Après la séance',
            })
        })

        it('laisse le focus où l’utilisateur l’a mis pendant que la requête était en vol', async () => {
            succes.differe = true
            const { wrapper } = await monterAvecLesVraisChamps(MEASUREMENTS)
            await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
            await flushPromises()

            const ailleurs = document.createElement('button')
            document.body.appendChild(ailleurs)
            onTestFinished(() => ailleurs.remove())

            await wrapper.find('form').trigger('submit')
            ailleurs.focus()
            await succes.rappel()
            await flushPromises()

            expect(document.activeElement).toBe(ailleurs)
        })

        it('rend le focus au bouton quand la requête aboutit après un délai et que le focus est perdu', async () => {
            succes.differe = true
            const { wrapper } = await monterAvecLesVraisChamps(MEASUREMENTS)
            await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
            await flushPromises()
            await wrapper.find('form').trigger('submit')

            await succes.rappel()
            await flushPromises()

            expect(document.activeElement).toBe(wrapper.get('button[aria-label="Ajouter une mesure"]').element)
        })

        it('fait de même depuis le bouton de l’état vide', async () => {
            const { wrapper, defiler } = await monterAvecLesVraisChamps([])

            await wrapper.find('[data-testid="empty-state-measurement"]').trigger('click')
            await flushPromises()

            expect(defiler).toHaveBeenCalledTimes(1)
            expect(document.activeElement).toBe(wrapper.find('input[type="number"]').element)
        })
    })

    it('folds itself back up once saved, uncovering the entry that was just added', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await click(wrapper, 'Ajouter')
        await wrapper.find('form').trigger('submit')
        await flushPromises()

        expect(wrapper.find('form').exists()).toBe(false)
    })
})

/**
 * Deleting a weigh-in cannot be undone from the interface, and the button sits
 * one tap away from the row it belongs to.
 */
describe('Measurements/Index deletion', () => {
    /** Le nom du bouton écrit le jour en français (« mer. 5 août 2026 »), jamais en ISO : on le cherche par ce jour. */
    const JOURS = { '2026-08-05': '5 août 2026', '2026-08-12': '12 août 2026' }

    const deleteButtonFor = (wrapper, day) =>
        wrapper.find(`[aria-label^="Supprimer la mesure du"][aria-label$="${JOURS[day]}"]`)

    /*
     * La question est posée par un dialogue de l'application, plus par
     * `confirm()`. Ce n'était pas qu'une affaire d'apparence : sur mobile,
     * plusieurs navigateurs suppriment la boîte native après quelques appels, et
     * le geste s'exécute alors SANS question. Une confirmation qui peut
     * disparaître n'est pas une confirmation.
     */
    const dialogue = (wrapper) => wrapper.findComponent({ name: 'ConfirmDialog' })

    it('demande avant de supprimer, et ne supprime rien tant que rien n’est confirmé', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        expect(dialogue(wrapper).props('ouvert')).toBe(false)

        await deleteButtonFor(wrapper, '2026-08-05').trigger('click')

        expect(dialogue(wrapper).props('ouvert')).toBe(true)
        expect(routerDelete).not.toHaveBeenCalled()
    })

    it('nomme la mesure qu’on s’apprête à perdre', async () => {
        // Ce que `confirm()` ne pouvait pas faire : « Supprimer cette entrée ? »
        // ne dit pas laquelle, et l'utilisateur qui hésite doit fermer pour
        // aller vérifier.
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await deleteButtonFor(wrapper, '2026-08-05').trigger('click')

        expect(dialogue(wrapper).props('description')).toContain('5 août 2026')
    })

    it('laisse l’entrée tranquille quand on annule', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await deleteButtonFor(wrapper, '2026-08-05').trigger('click')
        await dialogue(wrapper).vm.$emit('annuler')

        expect(dialogue(wrapper).props('ouvert')).toBe(false)
        expect(routerDelete).not.toHaveBeenCalled()
    })

    it('deletes the entry whose row the button sits in, not the newest one', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        await deleteButtonFor(wrapper, '2026-08-05').trigger('click')
        await dialogue(wrapper).vm.$emit('confirmer')

        expect(routerDelete.mock.calls[0][0]).toBe('/body-measurements/2')
    })

    it('names the day it would remove, since every row carries the same icon', async () => {
        const wrapper = await mountPage(MeasurementsIndex, { measurements: MEASUREMENTS })

        // The timestamp arrives with a time on it, which no one needs read aloud.
        expect(deleteButtonFor(wrapper, '2026-08-12').exists()).toBe(true)
        expect(wrapper.find('[aria-label*="2026-08"]').exists()).toBe(false)
    })
})

/** Les parties proposées, avec le nom que la page affiche (`BodyPartMeasurement::LIBELLES`). */
const COMMON_PARTS = [
    { value: 'Neck', label: 'Cou' },
    { value: 'Chest', label: 'Poitrine' },
    { value: 'Waist', label: 'Taille' },
]

/** One row per part, the latest value and its move against the one before. */
const PARTS = [
    { part: 'Waist', label: 'Taille', current: 82.5, unit: 'cm', date: '2026-08-12', diff: -1.5 },
    { part: 'Biceps L', label: 'Biceps gauche', current: 38, unit: 'cm', date: '2026-08-10', diff: 0.75 },
    { part: 'Chest', label: 'Poitrine', current: 104, unit: 'cm', date: '2026-08-01', diff: 0 },
]

/**
 * The chips are a shortcut onto a free-text field: whatever they set has to be
 * the value that is saved. The chip writes the French name the user reads, and
 * the server files it under the part's key (« Taille » → `Waist`), where the
 * earlier measurements and the goals that follow them already are.
 */
describe('Measurements/Parts/Index part picker', () => {
    it('writes the tapped part into the field the form actually sends', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await click(wrapper, 'Ajouter')
        await click(wrapper, 'Taille')

        expect(wrapper.vm.form.part).toBe('Taille')
    })

    it('highlights the one chip that matches the field, so the choice is visible', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await click(wrapper, 'Ajouter')
        await click(wrapper, 'Poitrine')

        const highlighted = wrapper
            .findAll('button[aria-pressed]')
            .filter((chip) => chip.attributes('aria-pressed') === 'true')

        expect(highlighted).toHaveLength(1)
        expect(highlighted[0].text()).toBe('Poitrine')
    })

    /*
     * « Waist », « Thigh L » ou « Calf R » ne disent rien à un francophone, et
     * L et R moins encore (#1974) : ni les pastilles, ni les cartes, ni le
     * champ rempli par une pastille, ni son exemple ne montrent la clef.
     */
    it('ne montre aucune clef anglaise, ni dans les pastilles, ni sur les cartes, ni dans le champ', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await click(wrapper, 'Ajouter')
        await click(wrapper, 'Taille')

        // GlassInput est remplacé par une boîte ici : le champ affiche ce que
        // porte `form.part`, que la pastille vient d'écrire.
        expect(wrapper.find('[placeholder="Ex. : Taille"]').exists()).toBe(true)
        expect(wrapper.vm.form.part).toBe('Taille')
        expect(wrapper.findAll('h3.titre-plat').map((titre) => titre.text())).toEqual(
            expect.arrayContaining(['Taille', 'Biceps gauche', 'Poitrine']),
        )
        expect(wrapper.text()).not.toMatch(/\b(Waist|Biceps L|Chest|Neck)\b/)
    })

    /**
     * « Partie du corps » était un libellé sans `for`, et le champ n'avait que
     * son placeholder : une fois une puce touchée, plus rien ne le nommait (#1972).
     */
    it('nomme le champ par son libellé, encore une fois rempli', async () => {
        const wrapper = mount(BodyPartsIndex, {
            props: structuredClone({ latestMeasurements: PARTS, commonParts: COMMON_PARTS }),
            global: {
                mocks: { route: globalThis.route },
                directives: { press: {} },
                stubs: { ...stubs, GlassInput: false },
            },
        })
        await flushPromises()

        await click(wrapper, 'Ajouter')
        await click(wrapper, 'Taille')

        const champ = wrapper.findAll('input').find((candidat) => candidat.element.value === 'Taille')

        expect(champ, 'le champ rempli par la puce').toBeTruthy()
        expect([...champ.element.labels].map((libelle) => libelle.textContent.trim())).toEqual(['Partie du corps'])
    })
})

describe('Measurements/Parts/Index add form', () => {
    it('affiche le refus du serveur sur l’unité, qui avait un champ sans voix (#2355)', async () => {
        const wrapper = mount(BodyPartsIndex, {
            props: structuredClone({ latestMeasurements: PARTS, commonParts: COMMON_PARTS }),
            global: {
                mocks: { route: globalThis.route },
                directives: { press: {} },
                stubs: { ...stubs, GlassSelect: { props: ['error'], template: '<p dusk="unite">{{ error }}</p>' } },
            },
        })

        await flushPromises()
        await click(wrapper, 'Ajouter')
        wrapper.vm.form.errors = { unit: 'L’unité choisie est invalide.' }
        await flushPromises()

        expect(wrapper.get('[dusk="unite"]').text()).toBe('L’unité choisie est invalide.')
    })

    it('envoie ce qui est tapé dans chacun des cinq champs, un par un', async () => {
        const wrapper = mount(BodyPartsIndex, {
            props: structuredClone({ latestMeasurements: PARTS, commonParts: COMMON_PARTS }),
            global: {
                mocks: { route: globalThis.route },
                directives: { press: {} },
                stubs: { ...stubs, GlassInput: false, GlassSelect: false },
            },
        })
        await flushPromises()
        await click(wrapper, 'Ajouter')

        await wrapper.get('#mesure-partie-du-corps').setValue('Taille')
        await wrapper.get('input[type="number"]').setValue('82.5')
        await wrapper.get('select').setValue('in')
        await wrapper.get('input[type="date"]').setValue('2026-08-01')
        await wrapper.findAll('input[type="text"]').at(-1).setValue('Le matin')
        await wrapper.find('form').trigger('submit')

        expect(formPost).toHaveBeenCalledWith('/body-parts.store', {
            part: 'Taille',
            value: '82.5',
            unit: 'in',
            measured_at: '2026-08-01',
            notes: 'Le matin',
        })
    })

    it('ouvre et referme le formulaire depuis le « + » de l’en-tête mobile', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await wrapper.get('button[aria-label="Ajouter une mesure"]').trigger('click')
        expect(wrapper.find('form').exists()).toBe(true)

        await wrapper.get('button[aria-label="Annuler la saisie"]').trigger('click')
        expect(wrapper.find('form').exists()).toBe(false)
    })

    it('écrit la partie sur la carte d’une mesure sans libellé', async () => {
        const wrapper = await mountPage(BodyPartsIndex, {
            latestMeasurements: [{ ...PARTS[0], label: null, part: 'Hips' }],
            commonParts: COMMON_PARTS,
        })

        expect(wrapper.get('h3.titre-plat').text()).toBe('Hips')
    })

    const fillAndSubmit = async (wrapper) => {
        await click(wrapper, 'Ajouter')
        Object.assign(wrapper.vm.form, {
            part: 'Taille',
            value: '82.5',
            unit: 'in',
            measured_at: '2026-08-01',
            notes: 'Le matin',
        })
        await wrapper.find('form').trigger('submit')
        await flushPromises()
    }

    it('sends what was typed to the body-parts endpoint', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await fillAndSubmit(wrapper)

        expect(formPost).toHaveBeenCalledWith('/body-parts.store', {
            part: 'Taille',
            value: '82.5',
            unit: 'in',
            measured_at: '2026-08-01',
            notes: 'Le matin',
        })
    })

    it('keeps the part, the unit and the date, since measuring means going round the same list', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await fillAndSubmit(wrapper)

        expect(wrapper.vm.form.value).toBe('')
        expect(wrapper.vm.form.notes).toBe('')
        // Clearing these three would mean re-picking a part, a unit and a date
        // between every single tape measurement.
        expect(wrapper.vm.form.part).toBe('Taille')
        expect(wrapper.vm.form.unit).toBe('in')
        expect(wrapper.vm.form.measured_at).toBe('2026-08-01')
    })

    it('folds itself back up once saved', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        await fillAndSubmit(wrapper)

        expect(wrapper.find('form').exists()).toBe(false)
    })
})

describe('Measurements/Parts/Index la bascule « Ajouter » (#2354)', () => {
    const iconesDesBoutons = (wrapper) =>
        wrapper
            .findAll('button')
            .filter((bouton) => /^(add|close)/.test(bouton.text()))
            .map((bouton) => bouton.text().match(/^(add|close)/)[1])

    it('passe l’icône de « + » à « × » et le libellé à « Annuler » formulaire ouvert, dans les deux en-têtes', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        expect(iconesDesBoutons(wrapper)).toEqual(['add', 'add'])

        await click(wrapper, 'Ajouter')

        expect(iconesDesBoutons(wrapper)).toEqual(['close', 'close'])
        expect(wrapper.find('button[aria-label="Annuler la saisie"]').exists()).toBe(true)

        await click(wrapper, 'Annuler')

        expect(wrapper.find('form').exists()).toBe(false)
        expect(iconesDesBoutons(wrapper)).toEqual(['add', 'add'])
    })

    it('accepte deux décimales dans la valeur', async () => {
        const wrapper = mount(BodyPartsIndex, {
            props: structuredClone({ latestMeasurements: PARTS, commonParts: COMMON_PARTS }),
            global: {
                mocks: { route: globalThis.route },
                directives: { press: {} },
                stubs: { ...stubs, GlassInput: false },
            },
        })
        await flushPromises()
        await click(wrapper, 'Ajouter')

        expect(wrapper.get('input[type="number"]').attributes('step')).toBe('0.01')
    })
})

describe('Measurements/Parts/Index recent change', () => {
    it('draws the chart, with every part on it, as soon as one of them has moved', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        expect(wrapper.findComponent(BodyPartDiffChart).props('data')).toEqual(PARTS)
    })

    it('leaves the chart out when nothing has moved, rather than drawing a flat row of zeros', async () => {
        const unmoved = PARTS.map((measurement) => ({ ...measurement, diff: 0 }))

        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: unmoved, commonParts: COMMON_PARTS })

        expect(wrapper.findComponent(BodyPartDiffChart).exists()).toBe(false)
        expect(wrapper.text()).not.toContain('Évolution récente')
    })

    it('leaves the chart out on a first visit, when there is nothing to plot at all', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: [], commonParts: COMMON_PARTS })

        expect(wrapper.findComponent(BodyPartDiffChart).exists()).toBe(false)
    })
})

describe('Measurements/Parts/Index cards', () => {
    it('leads each card to that part own history', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        expect(wrapper.findAll('a').map((link) => link.attributes('href'))).toEqual([
            '/body-parts/Waist',
            '/body-parts/Biceps%20L',
            '/body-parts/Chest',
        ])
    })

    it('signs a gain and lets the minus speak for a loss', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        // Green up, red down: on a waist and on a biceps those mean opposite
        // things, so the colour only claims direction, never progress.
        expect(wrapper.find('div.text-trend-up').text()).toBe('+0,75')
        expect(wrapper.find('.text-trend-down').text()).toBe('-1,5')
    })

    /*
     * Sans langue, la date suivait celle de l'appareil : « 8/12/2026 » sur un
     * téléphone réglé en anglais pour le 12 août (#1976).
     */
    it('date chaque carte en jour/mois/année sur un appareil réglé en anglais', async () => {
        const rendre = simulerUnSystemeEnAnglais()

        try {
            const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

            expect(wrapper.text()).toContain('12/08/2026')
            expect(wrapper.text()).not.toContain('8/12/2026')
        } finally {
            rendre()
        }
    })

    it('says nothing at all about a part that has not moved', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: PARTS, commonParts: COMMON_PARTS })

        // A bare "0" beside a figure reads as a measurement, not as an absence.
        expect(wrapper.findAll('div.text-trend-up, div.text-trend-down')).toHaveLength(2)
    })
})

describe('Measurements/Parts/Index empty state', () => {
    it('says the list is empty and offers the way out of it', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: [], commonParts: COMMON_PARTS })

        expect(wrapper.text()).toContain('Aucune mesure enregistrée')

        await click(wrapper, 'Commencer')

        expect(wrapper.find('form').exists()).toBe(true)
    })

    it('stops saying the list is empty while a measurement is being typed into it', async () => {
        const wrapper = await mountPage(BodyPartsIndex, { latestMeasurements: [], commonParts: COMMON_PARTS })

        await click(wrapper, 'Commencer')

        expect(wrapper.text()).not.toContain('Aucune mesure enregistrée')
    })
})
