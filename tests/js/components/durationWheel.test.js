import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'

const triggerHaptic = vi.fn()
vi.mock('@/composables/useHaptics', () => ({ triggerHaptic: (...args) => triggerHaptic(...args) }))

import DurationWheel from '@/Components/Workout/DurationWheel.vue'

/**
 * The sheet is a native <dialog> in real use. The stub has to honour `show`:
 * one that always renders its slot would let every assertion below pass on a
 * sheet that never opened.
 */
const sheetStub = { props: ['show'], template: '<div v-if="show"><slot /></div>' }

const mountWheel = (props = {}) =>
    mount(DurationWheel, {
        props: { modelValue: 30, label: 'Durée, série 1, Planche', dusk: 'duration-input-0-0', ...props },
        global: { stubs: { Modal: sheetStub, GlassButton: { template: '<button><slot /></button>' } } },
    })

const trigger = (wrapper) => wrapper.get('[dusk="duration-input-0-0"]')
const column = (wrapper, key) => wrapper.get(`[dusk="duration-input-0-0-${key}"]`)

const openSheet = async (wrapper) => {
    await trigger(wrapper).trigger('click')
    await wrapper.vm.$nextTick()
}

const press = async (wrapper, key, name) => {
    await column(wrapper, key).trigger('keydown', { key: name })
    await wrapper.vm.$nextTick()
}

beforeEach(() => triggerHaptic.mockReset())

describe('DurationWheel — what the trigger shows', () => {
    it('shows hours, minutes and seconds', () => {
        expect(trigger(mountWheel({ modelValue: 1530 })).text()).toBe('00:25:30')
    })

    it('takes the spare width of its row, unless it shares the row', () => {
        expect(trigger(mountWheel()).classes()).toContain('flex-1')
        expect(trigger(mountWheel({ fill: false })).classes()).toContain('w-auto')
        expect(trigger(mountWheel({ fill: false })).classes()).not.toContain('flex-1')
    })

    it('shows the seconds an iPhone could not', () => {
        expect(trigger(mountWheel({ modelValue: 30 })).text()).toBe('00:00:30')
        expect(trigger(mountWheel({ modelValue: 45 })).text()).toBe('00:00:45')
    })

    /**
     * The wheels stop at 23 hours, and rounding a longer duration down to fit
     * them would report a smaller, plausible number — the same lie the old
     * `new Date(s * 1000).toISOString()` told when it wrapped past midnight.
     */
    it('reports a duration past 24 hours as what it is', () => {
        expect(trigger(mountWheel({ modelValue: 90061 })).text()).toBe('25:01:01')
    })

    it('treats nothing, and nonsense, as no duration', () => {
        for (const value of [null, undefined, NaN, -5]) {
            expect(trigger(mountWheel({ modelValue: value })).text(), String(value)).toBe('00:00:00')
        }
    })

    /** "00:10:00" is not a duration to a screen reader. */
    it('names itself in words', () => {
        expect(trigger(mountWheel({ modelValue: 630 })).attributes('aria-label')).toBe(
            'Durée, série 1, Planche : 10 minutes 30 secondes',
        )
        expect(trigger(mountWheel({ modelValue: 0 })).attributes('aria-label')).toBe(
            'Durée, série 1, Planche : aucune durée',
        )
    })
})

describe('DurationWheel — picking a duration', () => {
    it('opens on the value the set holds', async () => {
        const wrapper = mountWheel({ modelValue: 3661 })

        await openSheet(wrapper)

        expect(column(wrapper, 'hours').attributes('aria-valuenow')).toBe('1')
        expect(column(wrapper, 'minutes').attributes('aria-valuenow')).toBe('1')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('1')
    })

    /** Displayed truthfully above; here it has to come inside the wheels' range. */
    it('brings a duration past 24 hours inside the wheels', async () => {
        const wrapper = mountWheel({ modelValue: 90061 })

        await openSheet(wrapper)

        expect(column(wrapper, 'hours').attributes('aria-valuenow')).toBe('23')
    })

    it('does not open when the session is finished', async () => {
        const wrapper = mountWheel({ disabled: true })

        await openSheet(wrapper)

        expect(wrapper.find('[dusk="duration-input-0-0-hours"]').exists()).toBe(false)
    })

    it('emits the whole duration in seconds, and nothing before that', async () => {
        const wrapper = mountWheel({ modelValue: 30 })

        await openSheet(wrapper)
        await press(wrapper, 'minutes', 'PageDown')
        await press(wrapper, 'seconds', 'Home')

        expect(wrapper.emitted('update:modelValue')).toBeUndefined()

        await wrapper.get('[dusk="duration-input-0-0-confirm"]').trigger('click')

        expect(wrapper.emitted('update:modelValue')).toEqual([[600]])
    })

    it('emits zero, which is a duration someone chose', async () => {
        const wrapper = mountWheel({ modelValue: 30 })

        await openSheet(wrapper)
        await press(wrapper, 'seconds', 'Home')
        await wrapper.get('[dusk="duration-input-0-0-confirm"]').trigger('click')

        expect(wrapper.emitted('update:modelValue')).toEqual([[0]])
    })
})

describe('DurationWheel — scrolling a wheel', () => {
    const scrollTo = async (wrapper, key, rows) => {
        const element = column(wrapper, key).element

        element.scrollTop = rows * 44
        element.dispatchEvent(new Event('scroll'))
        await wrapper.vm.$nextTick()
    }

    it('reads the value under the band from the scroll position, with a detent per new value', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        await scrollTo(wrapper, 'minutes', 5)

        expect(column(wrapper, 'minutes').attributes('aria-valuenow')).toBe('5')
        expect(triggerHaptic).toHaveBeenCalledTimes(1)
        expect(triggerHaptic).toHaveBeenCalledWith('selection')

        await scrollTo(wrapper, 'minutes', 5)

        expect(triggerHaptic).toHaveBeenCalledTimes(1)
    })

    it('keeps a scroll that overshoots inside the range of the wheel', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        await scrollTo(wrapper, 'hours', 40)
        expect(column(wrapper, 'hours').attributes('aria-valuenow')).toBe('23')

        await scrollTo(wrapper, 'hours', -3)
        expect(column(wrapper, 'hours').attributes('aria-valuenow')).toBe('0')
    })

    it('confirms what the scroll picked', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        await scrollTo(wrapper, 'minutes', 2)
        await scrollTo(wrapper, 'seconds', 7)
        await wrapper.get('[dusk="duration-input-0-0-confirm"]').trigger('click')

        expect(wrapper.emitted('update:modelValue')).toEqual([[127]])
    })

    it('ignores the scroll of a wheel that has already left the page', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        const element = column(wrapper, 'minutes').element
        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Annuler')
            .trigger('click')

        element.scrollTop = 3 * 44
        element.dispatchEvent(new Event('scroll'))

        expect(triggerHaptic).not.toHaveBeenCalled()
    })
})

describe('DurationWheel — leaving the sheet', () => {
    it('drops the pick when the user cancels', async () => {
        const wrapper = mountWheel({ modelValue: 30 })

        await openSheet(wrapper)
        await press(wrapper, 'minutes', 'PageDown')
        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Annuler')
            .trigger('click')

        expect(wrapper.find('[dusk="duration-input-0-0-minutes"]').exists()).toBe(false)
        expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    })

    it('closes with the sheet when it asks to', async () => {
        const wrapper = mount(DurationWheel, {
            props: { modelValue: 30, label: 'Durée', dusk: 'duree' },
            global: {
                stubs: {
                    Modal: {
                        name: 'Modal',
                        props: ['show'],
                        emits: ['close'],
                        template: '<div v-if="show"><slot /></div>',
                    },
                    GlassButton: { template: '<button><slot /></button>' },
                },
            },
        })

        await wrapper.get('[dusk="duree"]').trigger('click')
        expect(wrapper.find('[role="spinbutton"]').exists()).toBe(true)

        wrapper.findComponent({ name: 'Modal' }).vm.$emit('close')
        await wrapper.vm.$nextTick()

        expect(wrapper.find('[role="spinbutton"]').exists()).toBe(false)
    })

    it('does not fail when the sheet renders nothing to scroll', async () => {
        const wrapper = mount(DurationWheel, {
            props: { modelValue: 30, label: 'Durée', dusk: 'duree' },
            global: { stubs: { Modal: { template: '<div />' }, GlassButton: true } },
        })

        await wrapper.get('[dusk="duree"]').trigger('click')
        await wrapper.vm.$nextTick()

        expect(wrapper.find('[role="spinbutton"]').exists()).toBe(false)
    })
})

describe('DurationWheel — without a dusk name or a value', () => {
    it('opens on zero and leaves the wheels without a dusk name', async () => {
        const wrapper = mount(DurationWheel, {
            props: { modelValue: null, label: 'Durée' },
            global: { stubs: { Modal: sheetStub, GlassButton: { template: '<button><slot /></button>' } } },
        })

        await wrapper.get('button').trigger('click')
        await wrapper.vm.$nextTick()

        const wheels = wrapper.findAll('[role="spinbutton"]')

        expect(wheels).toHaveLength(3)
        expect(wheels.map((wheel) => wheel.attributes('aria-valuenow'))).toEqual(['0', '0', '0'])
        expect(wheels.every((wheel) => wheel.attributes('dusk') === undefined)).toBe(true)
        expect(wrapper.find('[dusk$="-confirm"]').exists()).toBe(false)
    })
})

describe('DurationWheel — the keyboard, which is also how a test drives a wheel', () => {
    it('steps by one, and by ten', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)

        await press(wrapper, 'seconds', 'ArrowDown')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('1')

        await press(wrapper, 'seconds', 'PageDown')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('11')

        await press(wrapper, 'seconds', 'PageUp')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('1')

        await press(wrapper, 'seconds', 'ArrowUp')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('0')
    })

    it('stops at each end rather than wrapping', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)

        await press(wrapper, 'seconds', 'ArrowUp')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('0')

        await press(wrapper, 'seconds', 'End')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('59')

        await press(wrapper, 'seconds', 'ArrowDown')
        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('59')

        await press(wrapper, 'hours', 'End')
        expect(column(wrapper, 'hours').attributes('aria-valuenow')).toBe('23')
    })

    it('announces each column and its range', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)

        for (const [key, label, max] of [
            ['hours', 'Heures', '23'],
            ['minutes', 'Minutes', '59'],
            ['seconds', 'Secondes', '59'],
        ]) {
            const element = column(wrapper, key)

            expect(element.attributes('role')).toBe('spinbutton')
            expect(element.attributes('aria-label')).toBe(label)
            expect(element.attributes('aria-valuemin')).toBe('0')
            expect(element.attributes('aria-valuemax')).toBe(max)
            expect(element.attributes('tabindex')).toBe('0')
        }
    })

    it('leaves a key it does not handle to the browser', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        await press(wrapper, 'seconds', 'Tab')

        expect(column(wrapper, 'seconds').attributes('aria-valuenow')).toBe('0')
    })

    /** No-ops on iOS, where WebKit has no Vibration API; Android gets the detent. */
    it('asks for a detent on each step', async () => {
        const wrapper = mountWheel({ modelValue: 0 })

        await openSheet(wrapper)
        await press(wrapper, 'seconds', 'ArrowDown')

        expect(triggerHaptic).toHaveBeenCalledWith('selection')
    })
})
