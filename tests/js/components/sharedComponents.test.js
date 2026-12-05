import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { h, reactive } from 'vue'

/**
 * Four widgets that several screens lean on, each covered here through what it
 * promises the person using it rather than through its internals: whether the
 * menu is open, which fields a goal of a given kind asks for, what an exercise
 * row emits when it is acted on, and whether an account can be deleted without
 * the password being typed first.
 */
const hoisted = vi.hoisted(() => ({
    /** Every form handed out by the mocked `useForm`, newest last. */
    forms: [],
    formDelete: vi.fn(),
    detacherLAppareil: vi.fn(),
    /** La page d'Inertia : rendue par le serveur, ou servie depuis sa copie hors ligne (#2048). */
    page: { props: {} },
}))

/** Le détachement se teste dans useDeconnexion.test.js ; ici, seulement l'appel. */
vi.mock('@/composables/useAbonnementPush', async (importOriginal) => ({
    ...(await importOriginal()),
    detacherLAppareil: (...args) => hoisted.detacherLAppareil(...args),
}))

/*
 * `useForm` is replaced by a *reactive* stand-in on purpose. A plain object
 * would let every assertion below pass while the component never re-rendered:
 * `form.processing`, `form.errors` and `form.password` are all read from the
 * template, and a non-reactive mock freezes the first render forever.
 */
vi.mock('@inertiajs/vue3', async () => {
    const { reactive: makeReactive } = await vi.importActual('vue')

    return {
        Head: { template: '<div />' },
        Link: { props: ['href'], template: '<a :href="href"><slot /></a>' },
        useForm: (fields) => {
            const form = makeReactive({
                ...fields,
                errors: {},
                processing: false,
                delete: (...args) => hoisted.formDelete(...args),
                clearErrors: () => {
                    form.errors = {}
                },
                reset: () => {
                    Object.assign(form, fields)
                },
            })

            hoisted.forms.push(form)

            return form
        },
        usePage: () => hoisted.page,
    }
})

import Dropdown from '@/Components/UI/Dropdown.vue'
import DropdownLink from '@/Components/UI/DropdownLink.vue'
import GoalForm from '@/Components/Goals/GoalForm.vue'
import ExerciseCard from '@/Components/Workout/ExerciseCard.vue'
import DeleteUserForm from '@/Pages/Profile/Partials/DeleteUserForm.vue'
import SwipeableRow from '@/Components/UI/SwipeableRow.vue'
import { CATEGORY_BORDER_COLORS } from '@/Utils/constants'
import { ECRITURE_NON_CONFIRMEE, SUPPRESSION_DU_COMPTE_NON_CONFIRMEE } from '@/Utils/visitesHorsLigne'
import { annoncesPendant } from '../utils/annoncesSansReseau'
import { ID_DE_LA_RAISON_DES_ECRITURES } from '@/composables/useCopieHorsLigne'

beforeAll(() => {
    globalThis.route = (name, params) => ['', name, ...Object.values(params ?? {})].join('/')
})

/**
 * `v-press` is a real directive of the design system; the tests only need it to
 * exist. `route` is Ziggy's global, which a `<script setup>` template resolves
 * through the app instance rather than through `globalThis`.
 */
const global = { directives: { press: {} }, mocks: { route: (...args) => globalThis.route(...args) } }

describe('Dropdown', () => {
    /** The trigger is a real button, as every caller renders one, so focus and Enter behave. */
    const mountDropdown = (props = {}) =>
        mount(Dropdown, {
            props,
            attachTo: document.body,
            global,
            slots: {
                trigger: (slotProps) =>
                    h(
                        'button',
                        { type: 'button', 'data-testid': 'trigger', 'aria-expanded': String(slotProps.open) },
                        'Menu',
                    ),
                // A real menu entry is a link; the default is stopped only so
                // jsdom does not complain about navigating away.
                content: () =>
                    h(
                        'a',
                        { href: '/profile', 'data-testid': 'item', onClick: (event) => event.preventDefault() },
                        'Profil',
                    ),
            },
        })

    /** The floating panel; `.z-modale` is the only element carrying the menu. */
    const panel = (wrapper) => wrapper.get('.z-modale')

    /** The full-screen catcher sitting between the page and the panel. */
    const backdrop = (wrapper) => wrapper.get('.z-nav')

    const pressEscape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    it('keeps the menu shut until the trigger is used', () => {
        const wrapper = mountDropdown()

        expect(panel(wrapper).isVisible()).toBe(false)
        expect(backdrop(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    it('opens on the trigger, and shuts on the trigger again', async () => {
        const wrapper = mountDropdown()

        await wrapper.get('[data-testid="trigger"]').trigger('click')
        expect(panel(wrapper).isVisible()).toBe(true)

        await wrapper.get('[data-testid="trigger"]').trigger('click')
        expect(panel(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    /*
     * Le panneau flotte AU-DESSUS de la page : il lui faut une surface a lui.
     *
     * Sa valeur par defaut etait `bg-surface-card/10` — du blanc a 10 % sur le fond
     * clair de l'application, c'est-a-dire un fantome (#1314). Le test vise la
     * classe de surface plutot qu'une couleur precise : c'est
     * `verre-epais` qui porte le jeton, et lui seul suit le theme.
     */
    it('pose une surface opaque sous le menu, pas un voile', () => {
        const wrapper = mountDropdown()
        const classes = panel(wrapper).find('div').classes()

        expect(classes).toContain('verre-epais')
        expect(classes.join(' ')).not.toMatch(/bg-surface-card\/(?:5|10|20|30|40)\b/)

        wrapper.unmount()
    })

    it('shuts when the page behind it is clicked', async () => {
        const wrapper = mountDropdown()

        await wrapper.get('[data-testid="trigger"]').trigger('click')
        await backdrop(wrapper).trigger('click')

        expect(panel(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    it('shuts after a menu entry is chosen', async () => {
        // Without this the menu stays open over the page it has just navigated to.
        const wrapper = mountDropdown()

        await wrapper.get('[data-testid="trigger"]').trigger('click')
        await wrapper.get('[data-testid="item"]').trigger('click')

        expect(panel(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    it('shuts on Escape', async () => {
        const wrapper = mountDropdown()

        await wrapper.get('[data-testid="trigger"]').trigger('click')
        pressEscape()
        await wrapper.vm.$nextTick()

        expect(panel(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    describe('au clavier (#2355)', () => {
        const mountMenu = () =>
            mount(Dropdown, {
                attachTo: document.body,
                global,
                slots: {
                    trigger: () => h('button', { type: 'button', 'data-testid': 'trigger' }, 'Menu'),
                    content: () => [
                        h('a', { href: '/a', 'data-testid': 'a' }, 'A'),
                        h('a', { href: '/b', 'data-testid': 'b' }, 'B'),
                        h('button', { type: 'button', 'data-testid': 'c' }, 'C'),
                    ],
                },
            })
        const touche = async (wrapper, cible, key) => {
            await wrapper.get(`[data-testid="${cible}"]`).trigger('keydown', { key })
        }
        const actif = () => document.activeElement?.getAttribute('data-testid')

        it('donne le focus à la première entrée dès l’ouverture', async () => {
            const wrapper = mountMenu()

            await wrapper.get('[data-testid="trigger"]').trigger('click')
            await flushPromises()

            expect(actif()).toBe('a')
            wrapper.unmount()
        })

        it('parcourt les entrées aux flèches, en boucle, et à Début et Fin', async () => {
            const wrapper = mountMenu()

            await wrapper.get('[data-testid="trigger"]').trigger('click')
            await flushPromises()
            await touche(wrapper, 'a', 'ArrowDown')
            expect(actif()).toBe('b')
            await touche(wrapper, 'b', 'End')
            expect(actif()).toBe('c')
            await touche(wrapper, 'c', 'ArrowDown')
            expect(actif()).toBe('a')
            await touche(wrapper, 'a', 'ArrowUp')
            expect(actif()).toBe('c')
            await touche(wrapper, 'c', 'Home')
            expect(actif()).toBe('a')
            wrapper.unmount()
        })

        it('part de la dernière entrée à la flèche haut quand le focus est hors du menu', async () => {
            const wrapper = mountMenu()

            await wrapper.get('[data-testid="trigger"]').trigger('click')
            await flushPromises()
            wrapper.get('[data-testid="trigger"]').element.focus()
            await touche(wrapper, 'a', 'ArrowUp')

            expect(actif()).toBe('c')
            wrapper.unmount()
        })

        it('laisse le focus et la touche tranquilles pour une touche qui ne parcourt rien', async () => {
            const wrapper = mountMenu()

            await wrapper.get('[data-testid="trigger"]').trigger('click')
            await flushPromises()
            const touchePressee = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
            wrapper.get('[data-testid="a"]').element.dispatchEvent(touchePressee)

            expect(touchePressee.defaultPrevented).toBe(false)
            expect(actif()).toBe('a')
            wrapper.unmount()
        })

        it('n’ouvre pas le menu à une autre touche, ni ne retient la flèche bas d’un menu déjà ouvert', async () => {
            const wrapper = mountMenu()
            const declencheur = wrapper.get('[data-testid="trigger"]').element
            const envoyer = (key) => {
                const evenement = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
                declencheur.dispatchEvent(evenement)

                return evenement
            }

            expect(envoyer('Enter').defaultPrevented).toBe(false)
            expect(panel(wrapper).isVisible()).toBe(false)

            await wrapper.get('[data-testid="trigger"]').trigger('click')
            await flushPromises()

            expect(envoyer('ArrowDown').defaultPrevented).toBe(false)
            expect(panel(wrapper).isVisible()).toBe(true)
            wrapper.unmount()
        })

        it('ne cherche pas d’entrée si le menu disparaît avant que le focus ne vienne', async () => {
            const wrapper = mountMenu()

            wrapper.get('[data-testid="trigger"]').element.click()
            // Le rendu fait, le focus attend encore un tick : le menu part entre les deux.
            await wrapper.vm.$nextTick()
            wrapper.unmount()

            await flushPromises()

            expect(document.querySelector('[data-testid="a"]')).toBeNull()
        })

        it('s’ouvre à la flèche bas sur le déclencheur, et rend le focus au déclencheur à Échap', async () => {
            const wrapper = mountMenu()

            await touche(wrapper, 'trigger', 'ArrowDown')
            await flushPromises()
            expect(panel(wrapper).isVisible()).toBe(true)
            expect(actif()).toBe('a')

            pressEscape()
            await flushPromises()

            expect(panel(wrapper).isVisible()).toBe(false)
            expect(actif()).toBe('trigger')
            wrapper.unmount()
        })
    })

    it('never opens the menu on Escape', async () => {
        // Escape is a dismissal, not a toggle: a keystroke that opened a menu
        // nobody asked for would land on every page carrying the account menu.
        const wrapper = mountDropdown()

        pressEscape()
        await wrapper.vm.$nextTick()

        expect(panel(wrapper).isVisible()).toBe(false)

        wrapper.unmount()
    })

    it('tells the trigger whether the menu is open', async () => {
        // The slot prop is what lets a caller announce `aria-expanded`; a screen
        // reader has no other way of knowing the menu opened.
        const wrapper = mountDropdown()

        expect(wrapper.get('[data-testid="trigger"]').attributes('aria-expanded')).toBe('false')

        await wrapper.get('[data-testid="trigger"]').trigger('click')

        expect(wrapper.get('[data-testid="trigger"]').attributes('aria-expanded')).toBe('true')

        wrapper.unmount()
    })

    /*
     * Asserted through the listener registry rather than by pressing Escape after
     * unmount: the panel is detached by then, so a leaked listener is invisible
     * from the DOM. Handler identity is the point — removing a different function
     * leaves the old one attached, and the layout mounts one of these per page.
     */
    it('stops listening for Escape once it is gone', () => {
        const addSpy = vi.spyOn(document, 'addEventListener')
        const wrapper = mountDropdown()

        const registration = addSpy.mock.calls.find(([type]) => type === 'keydown')
        expect(registration).toBeDefined()

        const removeSpy = vi.spyOn(document, 'removeEventListener')
        wrapper.unmount()

        expect(removeSpy).toHaveBeenCalledWith('keydown', registration[1])

        addSpy.mockRestore()
        removeSpy.mockRestore()
    })

    it('hangs the menu from the side it was told to', () => {
        const classesFor = (align) => {
            const wrapper = mountDropdown(align === undefined ? {} : { align })
            const classes = panel(wrapper).classes()
            wrapper.unmount()

            return classes
        }

        expect(classesFor('right')).toContain('end-0')
        expect(classesFor('left')).toContain('start-0')

        // Right is the default, and it is what the account menu relies on.
        expect(classesFor(undefined)).toContain('end-0')

        // Anything else drops the anchoring rather than guessing a side.
        const centred = classesFor('center')
        expect(centred).toContain('origin-top')
        expect(centred).not.toContain('end-0')
        expect(centred).not.toContain('start-0')
    })

    it('gives the menu the width it was asked for', () => {
        const wrapper = mountDropdown({ width: '48' })

        expect(panel(wrapper).classes()).toContain('w-48')

        wrapper.unmount()
    })

    it('paints the panel with the content classes it was given', () => {
        const wrapper = mountDropdown({ contentClasses: 'py-2 bg-text-main' })

        // Par la structure — la surface interne est le seul enfant du panneau —
        // et non par `.rounded-2xl.border` : la bordure vient maintenant de la
        // classe de surface, qui la fait suivre le theme.
        expect(panel(wrapper).get('div').classes()).toEqual(expect.arrayContaining(['py-2', 'bg-text-main']))

        wrapper.unmount()
    })
})

/*
 * Le defaut que le panneau opaque ne suffisait pas a corriger.
 *
 * Les entrees etaient ecrites `text-surface-card/80` sur `bg-surface-card/10` : pensees pour
 * une surface sombre et translucide, alors que le menu flotte au-dessus du
 * fond clair de l'application. Rendre le panneau opaque a donc d'abord donne
 * du blanc sur du blanc — mesure a 17:1 apres correction, contre un rapport
 * de 1 avant (#1314).
 *
 * Le test interdit la couleur fautive plutot que d'imposer la bonne : c'est le
 * defaut qui doit rester impossible, pas la palette qui doit se figer.
 */
describe('DropdownLink', () => {
    const classes = () =>
        mount(DropdownLink, { props: { href: '/profile' }, global })
            .classes()
            .join(' ')

    it('n’écrit pas en blanc sur une surface claire', () => {
        expect(classes()).not.toMatch(/(?:^|\s)text-surface-card(?:\/\d+)?(?:\s|$)/)
    })

    it('prend le jeton de couleur de texte plutôt qu’une teinte en dur', () => {
        expect(classes()).toContain('text-text-main')
    })

    /*
     * La déconnexion ne peut pas être un lien : elle détache d'abord l'appareil
     * du compte, ce qu'un lien Inertia ne sait pas attendre (#1926). Sans
     * adresse, l'entrée est un bouton qui ne fait que transmettre le clic, avec
     * l'habillage des autres entrées du menu.
     */
    it('devient un bouton qui transmet le clic quand il n’a pas d’adresse', async () => {
        const auClic = vi.fn()
        const bouton = mount(DropdownLink, { attrs: { onClick: auClic }, slots: { default: 'Déconnexion' }, global })

        expect(bouton.element.tagName).toBe('BUTTON')
        expect(bouton.attributes('type')).toBe('button')
        expect(bouton.attributes('href')).toBeUndefined()
        expect(bouton.classes().join(' ')).toBe(classes())

        await bouton.trigger('click')

        expect(auClic).toHaveBeenCalledTimes(1)
    })
})

describe('GoalForm', () => {
    const EXERCISES = [
        { id: 3, name: 'Développé couché' },
        { id: 5, name: 'Squat' },
    ]

    const MEASUREMENTS = [
        { value: 'chest', label: 'Poitrine' },
        { value: 'body_fat', label: 'Masse grasse' },
    ]

    /**
     * Stands in for the Inertia form the parent owns. Reactive, because the
     * component watches four of its fields and v-models into the rest.
     */
    const goalForm = (fields = {}) =>
        reactive({
            type: 'weight',
            exercise_id: '',
            measurement_type: '',
            target_value: '',
            start_value: '',
            title: '',
            deadline: '',
            processing: false,
            errors: {},
            ...fields,
        })

    const mountGoalForm = (form, props = {}) =>
        mount(GoalForm, {
            props: { form, exercises: EXERCISES, measurementTypes: MEASUREMENTS, ...props },
            global,
        })

    /** The visible label of every field, in the order they are read. */
    const fieldLabels = (wrapper) =>
        wrapper.findAll('label').map((label) =>
            label
                .text()
                .replace(/\s*\*$/, '')
                .trim(),
        )

    /** The control a label points at, found the way a user finds it: by its label. */
    const fieldNamed = (wrapper, text) => {
        const label = wrapper.findAll('label').find((candidate) => candidate.text().startsWith(text))

        return wrapper.get(`#${label.attributes('for')}`)
    }

    const isMarkedRequired = (wrapper, text) =>
        wrapper
            .findAll('label')
            .find((candidate) => candidate.text().startsWith(text))
            .text()
            .includes('*')

    /** What a screen reader would read out for a field, following aria-describedby. */
    const errorShownFor = (wrapper, text) => {
        const described = fieldNamed(wrapper, text).attributes('aria-describedby')

        return wrapper.get(`#${described}`).get('p').text()
    }

    it('asks for an exercise on a strength goal and on a volume goal', () => {
        for (const type of ['weight', 'volume']) {
            const wrapper = mountGoalForm(goalForm({ type }))

            expect(fieldLabels(wrapper)).toContain('Exercice')
            expect(fieldLabels(wrapper)).not.toContain('Mensuration')

            wrapper.unmount()
        }
    })

    it('asks for a measurement, and no exercise, on a measurement goal', () => {
        const wrapper = mountGoalForm(goalForm({ type: 'measurement' }))

        expect(fieldLabels(wrapper)).toContain('Mensuration')
        expect(fieldLabels(wrapper)).not.toContain('Exercice')

        wrapper.unmount()
    })

    it('asks for neither on a frequency goal', () => {
        const wrapper = mountGoalForm(goalForm({ type: 'frequency' }))

        expect(fieldLabels(wrapper)).not.toContain('Exercice')
        expect(fieldLabels(wrapper)).not.toContain('Mensuration')

        wrapper.unmount()
    })

    it('swaps the fields over when the kind of goal changes', async () => {
        const form = goalForm({ type: 'weight' })
        const wrapper = mountGoalForm(form)

        form.type = 'measurement'
        await wrapper.vm.$nextTick()

        expect(fieldLabels(wrapper)).toContain('Mensuration')
        expect(fieldLabels(wrapper)).not.toContain('Exercice')

        wrapper.unmount()
    })

    it('offers every kind of goal the server accepts', () => {
        const wrapper = mountGoalForm(goalForm())

        // The disabled first entry is the placeholder, not a choice.
        const options = [...fieldNamed(wrapper, "Type d'objectif").element.options]
            .filter((option) => !option.disabled)
            .map((option) => [option.value, option.text])

        expect(options).toEqual([
            ['weight', 'Force (Poids max)'],
            ['frequency', 'Fréquence (Séances)'],
            ['volume', 'Volume (Max par séance)'],
            ['measurement', 'Mensuration'],
        ])

        wrapper.unmount()
    })

    it('offers a deadline whatever the kind of goal', () => {
        for (const type of ['weight', 'frequency', 'volume', 'measurement']) {
            const wrapper = mountGoalForm(goalForm({ type }))

            expect(fieldLabels(wrapper)).toContain('Échéance (facultatif)')

            wrapper.unmount()
        }
    })

    describe('échéance', () => {
        afterEach(() => {
            vi.useRealTimers()
        })

        /*
         * Le serveur refuse une échéance passée (`after:today`), et le
         * sélecteur la proposait quand même : le message d'erreur était le seul
         * à le dire (#1975).
         */
        it('ne propose que des dates à venir pour un nouvel objectif', () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date(2026, 9, 5, 10, 0, 0))
            const wrapper = mountGoalForm(goalForm())

            expect(fieldNamed(wrapper, 'Échéance').attributes('min')).toBe('2026-10-06')

            wrapper.unmount()
        })

        it('laisse un objectif modifié garder son échéance passée, et borne toute nouvelle date', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date(2026, 9, 5, 10, 0, 0))
            const form = goalForm({ deadline: '2026-09-01' })
            const wrapper = mountGoalForm(form)

            expect(fieldNamed(wrapper, 'Échéance').attributes('min')).toBeUndefined()

            form.deadline = '2026-11-01'
            await wrapper.vm.$nextTick()

            expect(fieldNamed(wrapper, 'Échéance').attributes('min')).toBe('2026-10-06')

            wrapper.unmount()
        })
    })

    it('demands a target and a title, and lets the starting value be left out', () => {
        const wrapper = mountGoalForm(goalForm())

        expect(isMarkedRequired(wrapper, 'Valeur cible')).toBe(true)
        expect(isMarkedRequired(wrapper, 'Titre du défi')).toBe(true)
        expect(isMarkedRequired(wrapper, 'Valeur de départ')).toBe(false)
        expect(isMarkedRequired(wrapper, 'Échéance')).toBe(false)

        wrapper.unmount()
    })

    it("puts each of the server's complaints on the field it is about", async () => {
        const form = goalForm({
            type: 'measurement',
            errors: {
                type: 'Type inconnu',
                measurement_type: 'Mesure inconnue',
                target_value: 'Cible obligatoire',
                title: 'Titre obligatoire',
                deadline: 'Date passée',
            },
        })
        const wrapper = mountGoalForm(form)

        expect(errorShownFor(wrapper, "Type d'objectif")).toBe('Type inconnu')
        expect(errorShownFor(wrapper, 'Mensuration')).toBe('Mesure inconnue')
        expect(errorShownFor(wrapper, 'Valeur cible')).toBe('Cible obligatoire')
        expect(errorShownFor(wrapper, 'Titre du défi')).toBe('Titre obligatoire')
        expect(errorShownFor(wrapper, 'Échéance (facultatif)')).toBe('Date passée')

        wrapper.unmount()
    })

    it('submits without leaving the page', () => {
        const wrapper = mountGoalForm(goalForm())
        const event = new Event('submit', { bubbles: true, cancelable: true })

        wrapper.get('form').element.dispatchEvent(event)

        expect(wrapper.emitted('submit')).toHaveLength(1)
        expect(event.defaultPrevented).toBe(true)

        wrapper.unmount()
    })

    it('backs out without submitting', async () => {
        const wrapper = mountGoalForm(goalForm())

        const cancel = wrapper.findAll('button').find((button) => button.text() === 'Annuler')
        await cancel.trigger('click')

        expect(wrapper.emitted('cancel')).toHaveLength(1)
        expect(wrapper.emitted('submit')).toBeUndefined()

        wrapper.unmount()
    })

    it('names the submit button, defaulting to Enregistrer', () => {
        const byDefault = mountGoalForm(goalForm())
        expect(byDefault.get('[dusk="goal-submit"]').text()).toBe('Enregistrer')
        byDefault.unmount()

        const named = mountGoalForm(goalForm(), { submitLabel: 'Mettre à jour' })
        expect(named.get('[dusk="goal-submit"]').text()).toBe('Mettre à jour')
        named.unmount()
    })

    it('bars a second submission while the first is in flight', async () => {
        const form = goalForm()
        const wrapper = mountGoalForm(form)

        expect(wrapper.get('[dusk="goal-submit"]').attributes('disabled')).toBeUndefined()

        form.processing = true
        await wrapper.vm.$nextTick()

        expect(wrapper.get('[dusk="goal-submit"]').attributes('disabled')).toBeDefined()
        expect(wrapper.get('[dusk="goal-submit"]').attributes('aria-busy')).toBe('true')

        wrapper.unmount()
    })

    it('names a strength goal after its target and its exercise', async () => {
        const form = goalForm({ target_value: 100 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = 3
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Soulever 100 kg au Développé couché')

        wrapper.unmount()
    })

    it('écrit la cible du titre en nombre français, avec deux décimales au plus (#2355)', async () => {
        const form = goalForm({ target_value: '62.5' })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = 3
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Soulever 62,5 kg au Développé couché')

        form.target_value = '62.25'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Soulever 62,25 kg au Développé couché')

        wrapper.unmount()
    })

    it('laisse le pas de la valeur cible et de départ à deux décimales (#2354)', () => {
        const wrapper = mountGoalForm(goalForm({ type: 'weight' }))

        expect(wrapper.findAll('input[type="number"]').map((champ) => champ.attributes('step'))).toEqual([
            '0.01',
            '0.01',
        ])

        wrapper.unmount()
    })

    it('recognises the exercise even though the select hands back a string', async () => {
        // `<select>` values are always strings; the ids they are compared with
        // come off the database as numbers. A strict comparison names nothing.
        const form = goalForm({ target_value: 100 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = '3'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Soulever 100 kg au Développé couché')

        wrapper.unmount()
    })

    it('measures a body-fat goal in percent and every other one in centimetres', async () => {
        const inCm = goalForm({ type: 'measurement', target_value: 105 })
        const cmWrapper = mountGoalForm(inCm, { autoTitle: true })
        inCm.measurement_type = 'chest'
        await cmWrapper.vm.$nextTick()
        expect(inCm.title).toBe('Atteindre 105 cm de Poitrine')
        cmWrapper.unmount()

        const inPercent = goalForm({ type: 'measurement', target_value: 12 })
        const percentWrapper = mountGoalForm(inPercent, { autoTitle: true })
        inPercent.measurement_type = 'body_fat'
        await percentWrapper.vm.$nextTick()
        expect(inPercent.title).toBe('Atteindre 12 % de Masse grasse')
        percentWrapper.unmount()
    })

    it('names a frequency goal after the number of sessions', async () => {
        const form = goalForm({ target_value: 50 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.type = 'frequency'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Atteindre 50 séances au total')

        wrapper.unmount()
    })

    it('accorde le titre d’un objectif d’une seule séance (#1980)', async () => {
        const form = goalForm({ target_value: 1 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.type = 'frequency'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Atteindre 1 séance au total')

        wrapper.unmount()
    })

    describe('objectif de fréquence par semaine', () => {
        it('propose la période, au total ou par semaine, sur un objectif de fréquence seulement', () => {
            const frequence = mountGoalForm(goalForm({ type: 'frequency', period: 'total' }))
            const options = [...fieldNamed(frequence, 'Période').element.options]
                .filter((option) => !option.disabled)
                .map((option) => [option.value, option.text])

            expect(options).toEqual([
                ['total', 'Au total'],
                ['week', 'Par semaine'],
            ])
            frequence.unmount()

            const charge = mountGoalForm(goalForm({ type: 'weight', period: 'total' }))
            expect(fieldLabels(charge)).not.toContain('Période')
            charge.unmount()
        })

        it('ne demande pas de départ, et parle de séances par semaine', () => {
            const wrapper = mountGoalForm(goalForm({ type: 'frequency', period: 'week' }))

            expect(fieldLabels(wrapper)).toContain('Séances par semaine')
            expect(fieldLabels(wrapper)).not.toContain('Valeur cible')
            expect(fieldLabels(wrapper)).not.toContain('Valeur de départ (facultatif)')
            expect(fieldNamed(wrapper, 'Séances par semaine').attributes('min')).toBe('1')
            expect(fieldNamed(wrapper, 'Séances par semaine').attributes('max')).toBe('14')

            wrapper.unmount()
        })

        it('garde le départ et la cible décimale d’un objectif au total', () => {
            const wrapper = mountGoalForm(goalForm({ type: 'frequency', period: 'total' }))

            expect(fieldLabels(wrapper)).toContain('Valeur cible')
            expect(fieldLabels(wrapper)).toContain('Valeur de départ (facultatif)')

            wrapper.unmount()
        })

        it('intitule l’objectif d’après la période, et le suit quand elle change', async () => {
            const form = goalForm({ target_value: 3, period: 'week' })
            const wrapper = mountGoalForm(form, { autoTitle: true })

            form.type = 'frequency'
            await wrapper.vm.$nextTick()
            expect(form.title).toBe('Faire 3 séances par semaine')

            form.period = 'total'
            await wrapper.vm.$nextTick()
            expect(form.title).toBe('Atteindre 3 séances au total')

            wrapper.unmount()
        })

        it('accorde le titre d’une séance par semaine', async () => {
            const form = goalForm({ target_value: 1, period: 'week' })
            const wrapper = mountGoalForm(form, { autoTitle: true })

            form.type = 'frequency'
            await wrapper.vm.$nextTick()

            expect(form.title).toBe('Faire 1 séance par semaine')

            wrapper.unmount()
        })
    })

    it('n’intitule pas un objectif par semaine tant que la cible n’est pas saisie', async () => {
        const form = goalForm({ period: 'week' })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.type = 'frequency'
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('')

        form.target_value = '3'
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('Faire 3 séances par semaine')

        wrapper.unmount()
    })

    it('explique la semaine sous la période plutôt que dans le libellé de l’option', () => {
        const wrapper = mountGoalForm(goalForm({ type: 'frequency', period: 'week' }))
        expect(wrapper.text()).toContain('Du lundi au dimanche')
        expect(fieldNamed(wrapper, 'Période').attributes('aria-describedby')).toBe('aide-periode')
        expect(wrapper.get('#aide-periode').text()).toContain('Du lundi au dimanche')

        const total = mountGoalForm(goalForm({ type: 'frequency', period: 'total' }))
        expect(total.text()).not.toContain('Du lundi au dimanche')

        wrapper.unmount()
        total.unmount()
    })

    it('leaves a question mark where the target has not been typed yet', async () => {
        // The title is written as soon as the kind of goal is chosen, which is
        // usually before the number is; `0` is a target nobody sets, so an empty
        // one must not read as "Soulever 0 kg".
        const byFrequency = goalForm()
        const frequencyWrapper = mountGoalForm(byFrequency, { autoTitle: true })
        byFrequency.type = 'frequency'
        await frequencyWrapper.vm.$nextTick()
        expect(byFrequency.title).toBe('Atteindre ? séances au total')
        frequencyWrapper.unmount()

        const byWeight = goalForm()
        const weightWrapper = mountGoalForm(byWeight, { autoTitle: true })
        byWeight.exercise_id = 5
        await weightWrapper.vm.$nextTick()
        expect(byWeight.title).toBe('Soulever ? kg au Squat')
        weightWrapper.unmount()

        const byMeasurement = goalForm({ type: 'measurement' })
        const measurementWrapper = mountGoalForm(byMeasurement, { autoTitle: true })
        byMeasurement.measurement_type = 'chest'
        await measurementWrapper.vm.$nextTick()
        expect(byMeasurement.title).toBe('Atteindre ? cm de Poitrine')
        measurementWrapper.unmount()
    })

    it('replaces the question mark as soon as the target is typed', async () => {
        // The page puts the kind of goal in the left column and the target in
        // the right, so this is the order most people fill it in. The watch
        // listed the three selectors and not the target, so nothing re-ran the
        // title when the number arrived: the placeholder stayed, and it was the
        // placeholder that got saved as the goal's name.
        const form = goalForm()
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.type = 'frequency'
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('Atteindre ? séances au total')

        form.target_value = '20'
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('Atteindre 20 séances au total')

        wrapper.unmount()
    })

    it('replaces it for a strength goal too, whichever field comes last', async () => {
        const form = goalForm()
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = 3
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('Soulever ? kg au Développé couché')

        form.target_value = '100'
        await wrapper.vm.$nextTick()
        expect(form.title).toBe('Soulever 100 kg au Développé couché')

        // And the other way round: target first, exercise second.
        const reversed = goalForm()
        const reversedWrapper = mountGoalForm(reversed, { autoTitle: true })

        reversed.target_value = '80'
        await reversedWrapper.vm.$nextTick()
        reversed.exercise_id = 5
        await reversedWrapper.vm.$nextTick()

        expect(reversed.title).toBe('Soulever 80 kg au Squat')

        wrapper.unmount()
        reversedWrapper.unmount()
    })

    it('stops renaming the goal once a title has been typed', async () => {
        // Picking a different exercise used to throw away a title the user had
        // just written.
        const form = goalForm({ target_value: 100 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        await fieldNamed(wrapper, 'Titre du défi').setValue('Mon défi à moi')

        form.exercise_id = 5
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Mon défi à moi')

        wrapper.unmount()
    })

    it('never renames the goal on the edit form', async () => {
        // Editing an existing goal must not overwrite the title it already has.
        const form = goalForm({ target_value: 100, title: 'Objectif de la rentrée' })
        const wrapper = mountGoalForm(form)

        form.exercise_id = 3
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Objectif de la rentrée')

        wrapper.unmount()
    })

    it('leaves the title alone for an exercise it cannot find', async () => {
        const form = goalForm({ target_value: 100, title: 'Intact' })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = 999
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Intact')

        wrapper.unmount()
    })

    it('leaves the title alone for a measurement it cannot find', async () => {
        const form = goalForm({ type: 'measurement', target_value: 40, title: 'Intact' })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.measurement_type = 'envergure'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Intact')

        wrapper.unmount()
    })

    it('names no volume goal on its own, leaving it to the user', async () => {
        // There is no sentence for a per-session volume; inventing one from the
        // strength wording would read "Soulever 8000 kg au Squat".
        const form = goalForm({ type: 'volume', target_value: 8000 })
        const wrapper = mountGoalForm(form, { autoTitle: true })

        form.exercise_id = 5
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('')

        wrapper.unmount()
    })

    it('writes what is typed back into the form the parent owns', async () => {
        const form = goalForm()
        const wrapper = mountGoalForm(form)

        await fieldNamed(wrapper, "Type d'objectif").setValue('weight')
        await fieldNamed(wrapper, 'Exercice').setValue('5')
        await fieldNamed(wrapper, 'Valeur cible').setValue('120')
        await fieldNamed(wrapper, 'Valeur de départ').setValue('60')
        await fieldNamed(wrapper, 'Échéance').setValue('2026-12-25')

        expect(form.type).toBe('weight')
        expect(form.exercise_id).toBe('5')
        expect(form.target_value).toBe('120')
        expect(form.start_value).toBe('60')
        expect(form.deadline).toBe('2026-12-25')

        wrapper.unmount()
    })

    it('mesure le poids de corps en kilogrammes, comme le serveur', async () => {
        const form = goalForm({ type: 'measurement', target_value: 82.5 })
        const wrapper = mountGoalForm(form, {
            autoTitle: true,
            measurementTypes: [{ value: 'weight', label: 'Poids de corps' }],
        })

        form.measurement_type = 'weight'
        await wrapper.vm.$nextTick()

        expect(form.title).toBe('Atteindre 82,5 kg de Poids de corps')

        wrapper.unmount()
    })

    it('écrit la période choisie dans le formulaire', async () => {
        const form = goalForm({ type: 'frequency', period: 'total' })
        const wrapper = mountGoalForm(form)

        await fieldNamed(wrapper, 'Période').setValue('week')

        expect(form.period).toBe('week')

        wrapper.unmount()
    })

    it('writes the measurement that was picked back into the form', async () => {
        const form = goalForm({ type: 'measurement' })
        const wrapper = mountGoalForm(form)

        await fieldNamed(wrapper, 'Mensuration').setValue('body_fat')

        expect(form.measurement_type).toBe('body_fat')

        wrapper.unmount()
    })
})

describe('ExerciseCard', () => {
    const EXERCISE = { id: 12, name: 'Soulevé de terre', type: 'strength', category: 'Dos' }

    /*
     * Deliberately no `fitness_center` among these: that string is the card's
     * fallback, and a map containing it cannot tell a lookup from a fallback.
     */
    const TYPE_ICONS = { strength: 'exercise', cardio: 'directions_run', timed: 'timer' }

    const BORDER_COLORS = { Dos: 'border-l-blue-500' }

    const typeLabel = (type) => ({ strength: 'Force', cardio: 'Cardio', timed: 'Temps' })[type] ?? type

    const editForm = (fields = {}) =>
        reactive({
            name: 'Soulevé de terre',
            type: 'strength',
            category: 'Dos',
            errors: {},
            processing: false,
            ...fields,
        })

    const mountCard = ({ exercise = EXERCISE, isEditing = false, form = editForm(), ...rest } = {}) =>
        mount(ExerciseCard, {
            props: {
                exercise,
                isEditing,
                editForm: form,
                category: exercise.category ?? 'Autres',
                types: [
                    { value: 'strength', label: 'Force' },
                    { value: 'cardio', label: 'Cardio' },
                ],
                categories: ['Dos', 'Pectoraux'],
                categoryBorderColors: BORDER_COLORS,
                typeIcons: TYPE_ICONS,
                typeLabel,
                ...rest,
            },
            global,
        })

    /** The round tile holding the type icon. */
    const iconTile = (wrapper) => wrapper.get('.size-14')

    it('shows the exercise, the label of its type and the icon that goes with it', () => {
        const wrapper = mountCard()

        expect(wrapper.text()).toContain('Soulevé de terre')
        expect(wrapper.text()).toContain('Force')
        expect(iconTile(wrapper).get('span').text()).toBe('exercise')

        wrapper.unmount()
    })

    /**
     * Le nom s'ouvre rempli : son placeholder ne se voit jamais, et c'était
     * son seul nom (#1402, #1972). Masqué comme ceux du type et de la
     * catégorie, le libellé reste lu.
     */
    it('nomme le champ du nom de l’exercice en modification', () => {
        const wrapper = mountCard({ isEditing: true })
        const champ = wrapper.get('[dusk="edit-exercise-name"]').element

        expect(champ.value).toBe('Soulevé de terre')
        expect([...champ.labels].map((libelle) => libelle.textContent.trim())).toEqual(["Nom de l'exercice"])
        expect(champ.labels[0].classList).toContain('sr-only')

        wrapper.unmount()
    })

    it('falls back to a generic icon for a type it has none for', () => {
        const wrapper = mountCard({ exercise: { ...EXERCISE, type: 'mobility' } })

        expect(iconTile(wrapper).get('span').text()).toBe('fitness_center')

        wrapper.unmount()
    })

    it('gives strength, cardio and everything else their own colour', () => {
        const tileFor = (type) => {
            const wrapper = mountCard({ exercise: { ...EXERCISE, type } })
            const classes = iconTile(wrapper).classes().join(' ')
            wrapper.unmount()

            return classes
        }

        expect(tileFor('strength')).toContain('text-accent-primary-deep')
        expect(tileFor('cardio')).toContain('bg-accent-state/30')
        expect(tileFor('timed')).toContain('text-accent-tertiary-deep')

        // The three branches must not collapse onto one another.
        expect(tileFor('strength')).not.toBe(tileFor('cardio'))
        expect(tileFor('cardio')).not.toBe(tileFor('timed'))
    })

    it('borders the card with the colour of its category, and greys an unknown one', () => {
        const known = mountCard()
        expect(known.get('[data-testid="exercise-card"]').classes()).toContain('border-l-blue-500')
        known.unmount()

        const unknown = mountCard({ exercise: { ...EXERCISE, category: 'Cardio doux' } })
        expect(unknown.get('[data-testid="exercise-card"]').classes()).toContain('border-l-border-strong!')
        unknown.unmount()
    })

    /*
     * `verre-regulier` pose `border: 1px solid` : le liseré de 6 px et sa couleur
     * ne passent que par le suffixe `!` (mesuré : 1 px gris translucide sans lui).
     */
    it('impose la largeur et la couleur du liseré de catégorie au verre de la carte', () => {
        const wrapper = mountCard()
        const classes = wrapper.get('[data-testid="exercise-card"]').classes()

        expect(classes).toContain('border-l-6!')
        expect(Object.values(CATEGORY_BORDER_COLORS).every((nom) => nom.endsWith('!'))).toBe(true)

        wrapper.unmount()
    })

    it('laisse deviner le glissement par un chevron discret, sous sm seulement', () => {
        const wrapper = mountCard()
        const chevron = wrapper.findAll('span').find((span) => span.text() === 'chevron_left')

        expect(chevron.attributes('aria-hidden')).toBe('true')
        expect(chevron.classes()).toEqual(expect.arrayContaining(['sm:hidden', 'opacity-55', 'text-text-muted']))

        wrapper.unmount()
    })

    it('links the row to the page of this exercise', () => {
        const wrapper = mountCard()

        expect(wrapper.get('[dusk="open-exercise-12"]').attributes('href')).toBe('/exercises.show/12')

        wrapper.unmount()
    })

    it('hands the whole exercise to the edit handler, from the desktop button and from the swipe', async () => {
        for (const selector of [
            '[data-testid="edit-exercise-button"]',
            '[data-testid="edit-exercise-button-mobile"]',
        ]) {
            const wrapper = mountCard()

            await wrapper.get(selector).trigger('click')

            expect(wrapper.emitted('start-edit')).toHaveLength(1)
            expect(wrapper.emitted('start-edit')[0][0]).toEqual(EXERCISE)

            wrapper.unmount()
        }
    })

    it('hides the whole button group below sm: a phone reaches edit and delete by swiping only', () => {
        const wrapper = mountCard()

        const groupe = wrapper.get('[data-testid="edit-exercise-button"]').element.parentElement

        expect(groupe.classList).toContain('max-sm:hidden')
        expect(groupe.contains(wrapper.get('[data-testid="delete-exercise-button"]').element)).toBe(true)
        expect(wrapper.find('[dusk="edit-exercise-btn-12"]').exists()).toBe(false)
        expect(wrapper.findAll('[data-testid="edit-exercise-button"]')).toHaveLength(1)

        wrapper.unmount()
    })

    it('hands only the id to the delete handler', async () => {
        const wrapper = mountCard()

        await wrapper.get('[data-testid="delete-exercise-button"]').trigger('click')

        expect(wrapper.emitted('delete')).toEqual([[12]])

        wrapper.unmount()
    })

    it('offers the same two actions behind a swipe', async () => {
        const wrapper = mountCard()

        await wrapper.get('[data-testid="edit-exercise-button-mobile"]').trigger('click')
        await wrapper.get('[data-testid="delete-exercise-button-mobile"]').trigger('click')

        expect(wrapper.emitted('start-edit')[0][0]).toEqual(EXERCISE)
        expect(wrapper.emitted('delete')).toEqual([[12]])

        wrapper.unmount()
    })

    it('names both buttons after the exercise they act on', () => {
        const wrapper = mountCard()

        expect(wrapper.get('[data-testid="edit-exercise-button"]').attributes('aria-label')).toBe(
            'Modifier Soulevé de terre',
        )
        expect(wrapper.get('[data-testid="delete-exercise-button"]').attributes('aria-label')).toBe(
            'Supprimer Soulevé de terre',
        )

        wrapper.unmount()
    })

    it('replaces the row with a form while it is being edited', () => {
        const wrapper = mountCard({ isEditing: true })

        expect(wrapper.find('[dusk="open-exercise-12"]').exists()).toBe(false)
        expect(wrapper.get('[dusk="edit-exercise-name"]').element.value).toBe('Soulevé de terre')
        expect(wrapper.get('[dusk="edit-exercise-type"]').element.value).toBe('strength')
        expect(wrapper.get('[dusk="edit-exercise-category"]').element.value).toBe('Dos')

        wrapper.unmount()
    })

    it('writes the edits back into the form the page owns', async () => {
        const form = editForm()
        const wrapper = mountCard({ isEditing: true, form })

        await wrapper.get('[dusk="edit-exercise-name"]').setValue('Soulevé roumain')
        await wrapper.get('[dusk="edit-exercise-type"]').setValue('cardio')
        await wrapper.get('[dusk="edit-exercise-category"]').setValue('')

        expect(form.name).toBe('Soulevé roumain')
        expect(form.type).toBe('cardio')
        expect(form.category).toBe('')

        wrapper.unmount()
    })

    it('lets an exercise be left without a category', () => {
        const wrapper = mountCard({ isEditing: true })

        const options = [...wrapper.get('[dusk="edit-exercise-category"]').element.options].map((option) => [
            option.value,
            option.text,
        ])

        expect(options).toEqual([
            ['', '— Aucune —'],
            ['Dos', 'Dos'],
            ['Pectoraux', 'Pectoraux'],
        ])

        wrapper.unmount()
    })

    it('saves on submit, handing back the exercise being edited', async () => {
        const wrapper = mountCard({ isEditing: true })
        const event = new Event('submit', { bubbles: true, cancelable: true })

        wrapper.get('form').element.dispatchEvent(event)

        expect(wrapper.emitted('update')).toEqual([[EXERCISE]])
        expect(event.defaultPrevented).toBe(true)

        wrapper.unmount()
    })

    it('backs out of the edit without saving', async () => {
        const wrapper = mountCard({ isEditing: true })

        await wrapper.get('[dusk="cancel-edit-btn"]').trigger('click')

        expect(wrapper.emitted('cancel-edit')).toHaveLength(1)
        expect(wrapper.emitted('update')).toBeUndefined()

        wrapper.unmount()
    })

    it('shows the reason the server refused the new name', () => {
        const wrapper = mountCard({ isEditing: true, form: editForm({ errors: { name: 'Nom déjà pris' } }) })

        expect(wrapper.text()).toContain('Nom déjà pris')

        wrapper.unmount()
    })

    it('locks the swipe while the row is being edited', () => {
        // Swiping a row that has turned into a form would drag the inputs away
        // from under the finger typing into them.
        const editing = mountCard({ isEditing: true })
        expect(editing.getComponent(SwipeableRow).props('disabled')).toBe(true)
        editing.unmount()

        const idle = mountCard()
        expect(idle.getComponent(SwipeableRow).props('disabled')).toBe(false)
        idle.unmount()
    })

    /*
     * Sur une copie hors ligne, ni la modification ni la suppression ne
     * partiraient (#2048, partie E) : le glissement ne les propose plus, et
     * chaque bouton dit pourquoi.
     */
    describe('sur une copie hors ligne', () => {
        beforeEach(() => {
            hoisted.page.props = { horsLigne: { copieDu: Date.now(), raison: 'reseau', datesDesProps: {} } }
        })

        afterEach(() => {
            hoisted.page.props = {}
        })

        it('ne propose ni de modifier ni de supprimer, et dit pourquoi', async () => {
            const wrapper = mountCard()
            const boutons = ['[data-testid="edit-exercise-button"]', '[data-testid="delete-exercise-button"]'].map(
                (selecteur) => wrapper.get(selecteur),
            )

            // La rangée coupée retire ses actions : ni le doigt ni le clavier n'atteignent les siennes.
            expect(wrapper.getComponent(SwipeableRow).props('disabled')).toBe(true)
            expect(wrapper.find('[data-testid="delete-exercise-button-mobile"]').exists()).toBe(false)

            for (const bouton of boutons) {
                expect(bouton.attributes('disabled')).toBeDefined()
                expect(bouton.attributes('aria-describedby')).toBe(ID_DE_LA_RAISON_DES_ECRITURES)
                await bouton.trigger('click')
            }

            expect(wrapper.emitted('start-edit')).toBeUndefined()
            expect(wrapper.emitted('delete')).toBeUndefined()

            wrapper.unmount()
        })

        it('les propose de nouveau sur une page que le serveur a rendue', () => {
            hoisted.page.props = {}
            const wrapper = mountCard()

            expect(wrapper.get('[data-testid="delete-exercise-button"]').attributes('disabled')).toBeUndefined()
            expect(wrapper.get('[data-testid="delete-exercise-button"]').attributes('aria-describedby')).toBeUndefined()

            wrapper.unmount()
        })
    })
})

describe('DeleteUserForm', () => {
    /**
     * The real Modal is a native <dialog> with its own test file; here it is a
     * passthrough that only honours `show`, so what is asserted is this
     * component's own gate rather than the dialog's machinery.
     */
    const ModalStub = {
        name: 'Modal',
        props: { show: { type: Boolean, default: false } },
        emits: ['close'],
        template: '<div v-if="show" class="modal"><slot /></div>',
    }

    const mountForm = (props = {}) =>
        mount(DeleteUserForm, {
            props,
            attachTo: document.body,
            global: { ...global, stubs: { Modal: ModalStub } },
        })

    /** The Inertia form the component created on mount. */
    const formOf = () => hoisted.forms[hoisted.forms.length - 1]

    const openConfirmation = async (wrapper) => {
        await wrapper.get('[data-testid="delete-account-button"]').trigger('click')
    }

    const passwordField = (wrapper) => wrapper.get('[data-testid="delete-password-input"]')

    beforeEach(() => {
        hoisted.forms.length = 0
        hoisted.formDelete.mockReset()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('keeps the confirmation out of sight until it is asked for', () => {
        const wrapper = mountForm()

        expect(wrapper.find('.modal').exists()).toBe(false)
        expect(wrapper.find('[data-testid="confirm-delete-button"]').exists()).toBe(false)

        wrapper.unmount()
    })

    /**
     * La suppression efface le compte et tout ce qui le désigne en base
     * (#1935), mais les sauvegardes quotidiennes de la base en gardent une
     * copie jusqu'à leur expiration. « Définitivement effacées » promettait
     * plus que ce que l'application tient. Et la durée se dit : sans archive
     * annuelle, aucune ne passe sept mois (#1938), ce que
     * `SauvegardesPlanifieesTest` vérifie sur la configuration.
     *
     * Les sauvegardes ne sont pas seules à garder une copie (#1938) : les
     * exceptions et les tâches en échec la gardent trente jours
     * (`TachesEnEchecTest`), les entrées d'audit d'avant #1670 sur les données
     * du compte 180 jours (`SuppressionDuCompteTest`). « Seules les
     * sauvegardes » promettait plus que cela. Les journaux du serveur, eux,
     * partent à quatorze jours, que la purge planifiée du volume `journaux`
     * tient (#2053, `JournauxDuJourPurgesTest`) ; mais leur seconde copie,
     * celle que garde `docker logs`, tourne par taille, pas par durée (#1938) :
     * la page ne lui promet aucune durée, seulement que de nouvelles lignes en
     * remplacent les traces.
     */
    it('ne promet pas un effacement que les sauvegardes et les journaux démentent', () => {
        const wrapper = mountForm()
        const promesse = wrapper.get('[data-testid="delete-account-promise"]').text()

        expect(promesse).toContain('sauvegardes')
        expect(promesse).toContain('sept mois au plus')
        expect(promesse).toContain("trente jours dans les rapports d'erreurs")
        expect(promesse).toContain("180 jours dans l'historique d'audit")
        expect(promesse).toContain('quatorze jours dans les journaux du serveur')
        expect(promesse).toContain(
            'Une seconde copie des journaux, bornée par sa taille, peut aussi en garder des traces sans durée garantie, le temps que de nouvelles lignes les remplacent.',
        )
        // Ce qu'un autre appareil garde hors ligne ne part qu'à son ouverture, passé trente jours, et la recherche à la page de connexion (#2050).
        expect(promesse).toContain(
            "Sur un autre appareil, les modifications faites hors ligne et jamais envoyées s'effacent à la première ouverture de l'application passé trente jours, et la dernière recherche d'exercice dès qu'une page de connexion s'y affiche.",
        )
        expect(promesse).not.toContain('Les journaux du serveur peuvent aussi en garder des traces')
        expect(promesse).not.toContain('définitivement')
        expect(promesse).not.toMatch(/seules?\b/i)

        wrapper.unmount()
    })

    it('asks for the password instead of deleting straight away', async () => {
        const wrapper = mountForm()

        await openConfirmation(wrapper)

        expect(wrapper.find('.modal').exists()).toBe(true)
        expect(passwordField(wrapper).exists()).toBe(true)
        expect(hoisted.formDelete).not.toHaveBeenCalled()

        wrapper.unmount()
    })

    it('nomme le champ du mot de passe, pas seulement par son placeholder', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        const champ = passwordField(wrapper).element

        expect([...champ.labels].map((libelle) => libelle.textContent.trim())).toEqual(['Mot de passe'])

        wrapper.unmount()
    })

    it('hides the password as it is typed', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        expect(passwordField(wrapper).attributes('type')).toBe('password')

        wrapper.unmount()
    })

    /*
     * Le champ demande le mot de passe actuel du compte : il le dit
     * (`autocomplete="current-password"`), comme la page de confirmation du
     * mot de passe, pour qu'un gestionnaire de mots de passe le remplisse
     * au lieu d'y voir un mot de passe à enregistrer (#2076). C'est aussi l'un
     * des buts de saisie que les WCAG demandent de déclarer (1.3.5). Il ne
     * porte pas d'identifiant : il ne change ni le mot de passe ni l'adresse
     * du compte, et un gestionnaire n'y a rien à ranger (`.ai/rules/js.md`).
     */
    it('déclare le mot de passe actuel du compte aux gestionnaires de mots de passe', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        expect(passwordField(wrapper).attributes('autocomplete')).toBe('current-password')
        expect(wrapper.find('input[autocomplete="username"]').exists()).toBe(false)

        wrapper.unmount()
    })

    it('sends nothing while the password sits unconfirmed', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        await passwordField(wrapper).setValue('correct horse')

        expect(formOf().password).toBe('correct horse')
        expect(hoisted.formDelete).not.toHaveBeenCalled()

        wrapper.unmount()
    })

    it('deletes the account, with the password, once the confirmation is confirmed', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await passwordField(wrapper).setValue('correct horse')

        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        expect(hoisted.formDelete).toHaveBeenCalledTimes(1)

        const [url, options] = hoisted.formDelete.mock.calls[0]
        expect(url).toBe('/profile.destroy')
        expect(options.preserveScroll).toBe(true)
        expect(formOf().password).toBe('correct horse')

        wrapper.unmount()
    })

    it('accepts Enter in the password field as the confirmation', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await passwordField(wrapper).setValue('correct horse')

        await passwordField(wrapper).trigger('keyup.enter')

        expect(hoisted.formDelete).toHaveBeenCalledTimes(1)

        wrapper.unmount()
    })

    it('shuts the confirmation when the server accepts', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        hoisted.formDelete.mock.calls[0][1].onSuccess()
        await wrapper.vm.$nextTick()

        expect(wrapper.find('.modal').exists()).toBe(false)

        wrapper.unmount()
    })

    /*
     * Le compte n'existe plus, et sa session non plus : l'appareil ne doit
     * plus rien recevoir à son nom (#1926). Le serveur n'a pas à être prévenu,
     * l'oubli répondrait 401 à une session close.
     */
    it('détache l’appareil, sans prévenir le serveur, une fois le compte supprimé', async () => {
        hoisted.detacherLAppareil.mockClear()
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        expect(hoisted.detacherLAppareil).not.toHaveBeenCalled()

        hoisted.formDelete.mock.calls[0][1].onSuccess()

        expect(hoisted.detacherLAppareil).toHaveBeenCalledWith({ prevenirLeServeur: false })

        wrapper.unmount()
    })

    it('garde l’appareil abonné quand le serveur refuse la suppression', async () => {
        hoisted.detacherLAppareil.mockClear()
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        hoisted.formDelete.mock.calls[0][1].onError()
        hoisted.formDelete.mock.calls[0][1].onFinish()

        expect(hoisted.detacherLAppareil).not.toHaveBeenCalled()

        wrapper.unmount()
    })

    /*
     * Sans réponse du serveur, la fenêtre de confirmation le dit elle-même
     * (#2048) : un toast du layout resterait sous la fenêtre, que `showModal()`
     * place au-dessus de toute la page. Et jamais « le compte n'est pas
     * supprimé », ni « l'enregistrement n'est pas confirmé » : la suppression
     * n'enregistre rien, et elle a pu arriver.
     */
    it('dit dans la fenêtre que la suppression n’est pas confirmée quand le serveur ne répond pas', async () => {
        hoisted.detacherLAppareil.mockClear()
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        const options = hoisted.formDelete.mock.calls[0][1]
        const { rendu, annonces } = annoncesPendant(() => options.onNetworkError({ code: 'ERR_NETWORK' }))
        options.onFinish()
        await wrapper.vm.$nextTick()

        expect(rendu).toBe(false)
        expect(annonces).toEqual([])
        expect(wrapper.find('.modal').exists()).toBe(true)
        expect(wrapper.get('[data-testid="delete-account-offline"]').text()).toContain(
            SUPPRESSION_DU_COMPTE_NON_CONFIRMEE,
        )
        expect(wrapper.text()).not.toContain(ECRITURE_NON_CONFIRMEE)
        expect(hoisted.detacherLAppareil).not.toHaveBeenCalled()

        wrapper.unmount()
    })

    it('retire l’avis sans réseau à la tentative suivante et à la fermeture', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        const avis = () => wrapper.find('[data-testid="delete-account-offline"]')

        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')
        hoisted.formDelete.mock.calls[0][1].onNetworkError({ code: 'ERR_NETWORK' })
        await wrapper.vm.$nextTick()
        expect(avis().exists()).toBe(true)

        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')
        expect(avis().exists()).toBe(false)

        hoisted.formDelete.mock.calls[1][1].onNetworkError({ code: 'ERR_NETWORK' })
        await wrapper.vm.$nextTick()
        await wrapper.get('[data-testid="cancel-delete-button"]').trigger('click')
        await openConfirmation(wrapper)
        expect(avis().exists()).toBe(false)

        wrapper.unmount()
    })

    it('laisse au rapporteur une erreur qui ne vient pas du réseau', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        const { rendu } = annoncesPendant(() => hoisted.formDelete.mock.calls[0][1].onNetworkError(new TypeError('x')))
        await wrapper.vm.$nextTick()

        expect(rendu).toBeUndefined()
        expect(wrapper.find('[data-testid="delete-account-offline"]').exists()).toBe(false)

        wrapper.unmount()
    })

    it('puts the cursor back in the password field when the server refuses', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        // Focus goes elsewhere first, so the assertion cannot pass by accident.
        wrapper.get('[data-testid="cancel-delete-button"]').element.focus()

        hoisted.formDelete.mock.calls[0][1].onError()
        await wrapper.vm.$nextTick()

        expect(document.activeElement).toBe(passwordField(wrapper).element)
        expect(wrapper.find('.modal').exists()).toBe(true)

        wrapper.unmount()
    })

    it('empties the password once the request is over, whatever it answered', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await passwordField(wrapper).setValue('correct horse')
        await wrapper.get('[data-testid="confirm-delete-button"]').trigger('click')

        hoisted.formDelete.mock.calls[0][1].onFinish()
        await wrapper.vm.$nextTick()

        expect(formOf().password).toBe('')

        wrapper.unmount()
    })

    it('deletes nothing when the user backs out, and forgets what was typed', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await passwordField(wrapper).setValue('correct horse')
        formOf().errors = { password: 'Mot de passe incorrect' }

        await wrapper.get('[data-testid="cancel-delete-button"]').trigger('click')

        expect(hoisted.formDelete).not.toHaveBeenCalled()
        expect(wrapper.find('.modal').exists()).toBe(false)
        expect(formOf().password).toBe('')
        expect(formOf().errors).toEqual({})

        wrapper.unmount()
    })

    it('forgets what was typed when the dialog closes itself', async () => {
        // Escape on the native <dialog> reaches the component only as `close`.
        const wrapper = mountForm()
        await openConfirmation(wrapper)
        await passwordField(wrapper).setValue('correct horse')

        wrapper.getComponent(ModalStub).vm.$emit('close')
        await wrapper.vm.$nextTick()

        expect(wrapper.find('.modal').exists()).toBe(false)
        expect(formOf().password).toBe('')
        expect(hoisted.formDelete).not.toHaveBeenCalled()

        wrapper.unmount()
    })

    it('shows the reason the server refused', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        formOf().errors = { password: 'Mot de passe incorrect' }
        await wrapper.vm.$nextTick()

        const described = passwordField(wrapper).attributes('aria-describedby')
        expect(wrapper.get(`#${described}`).text()).toContain('Mot de passe incorrect')

        wrapper.unmount()
    })

    it('bars a second confirmation while the first is in flight', async () => {
        const wrapper = mountForm()
        await openConfirmation(wrapper)

        expect(wrapper.get('[data-testid="confirm-delete-button"]').attributes('disabled')).toBeUndefined()

        formOf().processing = true
        await wrapper.vm.$nextTick()

        expect(wrapper.get('[data-testid="confirm-delete-button"]').attributes('disabled')).toBeDefined()
        expect(wrapper.get('[data-testid="confirm-delete-button"]').attributes('aria-busy')).toBe('true')

        wrapper.unmount()
    })

    /*
     * Un compte ouvert par Google, GitHub ou Apple reçoit un mot de passe tiré
     * au hasard, que personne ne connaît : la fenêtre qui le demande lui dit
     * comment en obtenir un, comme le formulaire de l'adresse (#2104). Sans
     * fournisseur, rien ne change.
     */
    describe('compte relié à un fournisseur de connexion', () => {
        const aide = (wrapper) => wrapper.find('[data-testid="profile-social-password-help"]')

        beforeEach(() => {
            hoisted.page.props = { auth: { user: { id: 7, email: 'camille@example.org' } } }
        })

        afterEach(() => {
            hoisted.page.props = {}
        })

        it('dit, dans la fenêtre de confirmation, comment obtenir un mot de passe', async () => {
            const wrapper = mountForm({ fournisseurDeConnexion: 'Google', peutRecevoirLeLienDeReinitialisation: true })

            expect(aide(wrapper).exists()).toBe(false)

            await openConfirmation(wrapper)

            expect(wrapper.get('.modal').find('[data-testid="profile-social-password-help"]').text()).toBe(
                'Ton compte est relié à Google. Si tu n’as jamais choisi de mot de passe, choisis-en un d’abord : déconnecte-toi, puis « Mot de passe oublié ? » sur la page de connexion. Le lien part à ton adresse actuelle, camille@example.org.',
            )
            // Sous le champ du mot de passe, qu'il explique, et avant le bouton qui supprime.
            const encadre = aide(wrapper).element
            const bouton = wrapper.get('[data-testid="confirm-delete-button"]').element
            expect(
                passwordField(wrapper).element.compareDocumentPosition(encadre) & Node.DOCUMENT_POSITION_FOLLOWING,
            ).toBeTruthy()
            expect(encadre.compareDocumentPosition(bouton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

            wrapper.unmount()
        })

        it('ne promet aucun lien quand la messagerie n’écrit pas l’adresse, et renvoie à un administrateur', async () => {
            hoisted.page.props = { auth: { user: { id: 7, email: 'camille(salle)@example.org' } } }
            const wrapper = mountForm({ fournisseurDeConnexion: 'GitHub', peutRecevoirLeLienDeReinitialisation: false })
            await openConfirmation(wrapper)

            expect(aide(wrapper).text()).toBe(
                'Ton compte est relié à GitHub. Si tu n’as jamais choisi de mot de passe, aucun lien ne peut t’en donner un : nous n’en envoyons pas à ton adresse actuelle, camille(salle)@example.org. Demande à un administrateur de l’application de la changer.',
            )
            expect(aide(wrapper).text()).not.toContain('Mot de passe oublié')

            wrapper.unmount()
        })

        it('ne montre rien à un compte sans fournisseur', async () => {
            const wrapper = mountForm()
            await openConfirmation(wrapper)

            expect(passwordField(wrapper).exists()).toBe(true)
            expect(aide(wrapper).exists()).toBe(false)

            wrapper.unmount()
        })

        /*
         * Le refus du serveur porte le même chemin sous le champ
         * (`DeleteUserRequest`) : l'encadré s'efface plutôt que de le répéter,
         * et revient à la fenêtre suivante.
         */
        it('s’efface quand le refus du serveur dit la même chose sous le champ', async () => {
            const wrapper = mountForm({ fournisseurDeConnexion: 'Google' })
            await openConfirmation(wrapper)

            formOf().errors = { password: 'Le mot de passe est incorrect. Ton compte est relié à Google. …' }
            await wrapper.vm.$nextTick()

            expect(aide(wrapper).exists()).toBe(false)

            await wrapper.get('[data-testid="cancel-delete-button"]').trigger('click')
            await openConfirmation(wrapper)

            expect(aide(wrapper).exists()).toBe(true)

            wrapper.unmount()
        })
    })
})
