import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

/*
 * Ce que la section des préférences de notification montre quand le serveur
 * refuse la saisie, quand le navigateur ne sait pas faire de push, et ce que
 * chaque interrupteur envoie. L'activation par étapes et les jours de rappel
 * sont dans `components/notificationPreferences.test.js`.
 */
const page = {
    props: {
        vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    },
}
const patch = vi.fn()

vi.mock('@inertiajs/vue3', () => ({ usePage: () => page }))
vi.mock('@/Utils/http', () => ({ http: { post: vi.fn() } }))
vi.mock('@/Utils/SyncService', () => ({ default: { patch: (...args) => patch(...args) } }))

import UpdateNotificationPreferencesForm from '@/Pages/Profile/Partials/UpdateNotificationPreferencesForm.vue'

const cle = page.props.vapidPublicKey

beforeAll(() => {
    globalThis.route = (name) => `/${name}`
    Object.defineProperty(window, 'Notification', {
        writable: true,
        configurable: true,
        value: { permission: 'default', requestPermission: vi.fn() },
    })
    Object.defineProperty(navigator, 'serviceWorker', {
        writable: true,
        configurable: true,
        value: {
            ready: Promise.resolve({
                pushManager: { getSubscription: vi.fn().mockResolvedValue(null), subscribe: vi.fn() },
            }),
        },
    })
})

beforeEach(() => {
    patch.mockReset()
    patch.mockResolvedValue({})
    page.props.vapidPublicKey = cle
})

afterEach(() => {
    Object.defineProperty(window, 'Notification', {
        writable: true,
        configurable: true,
        value: { permission: 'default', requestPermission: vi.fn() },
    })
})

const monter = (props = {}) =>
    mount(UpdateNotificationPreferencesForm, {
        props: { preferences: {}, hasPushSubscription: true, ...props },
        global: { stubs: { GlassSection: false } },
    })

const interrupteur = (wrapper, libelle) => wrapper.get(`button[role="switch"][aria-label="${libelle}"]`)

describe('les interrupteurs', () => {
    it('envoient les deux préférences telles que l’interrupteur les a laissées', async () => {
        const wrapper = monter()

        expect(interrupteur(wrapper, 'Records personnels (PR)').attributes('aria-checked')).toBe('true')

        await interrupteur(wrapper, 'Records personnels (PR)').trigger('click')
        await interrupteur(wrapper, "Rappels d'entraînement").trigger('click')
        await wrapper.get('form').trigger('submit')
        await flushPromises()

        expect(patch.mock.calls.at(-1)[1].preferences).toEqual({ personal_record: false, training_reminder: false })
        expect(wrapper.find('[dusk="reminder-days"]').exists()).toBe(false)

        wrapper.unmount()
    })
})

describe('un refus du serveur', () => {
    it('écrit sous les jours de rappel ce que le serveur dit des jours, sans erreur générale', async () => {
        patch.mockRejectedValue({
            response: { status: 422, data: { errors: { 'days.training_reminder': 'Choisis au moins un jour.' } } },
        })

        const wrapper = monter()

        await wrapper.get('form').trigger('submit')
        await flushPromises()

        expect(wrapper.get('[role="alert"]').text()).toBe('Choisis au moins un jour.')
        expect(wrapper.find('[dusk="notification-push-error"]').exists()).toBe(false)
        expect(wrapper.text()).not.toContain('Enregistré')

        wrapper.unmount()
    })
})

describe('le navigateur et le serveur de push', () => {
    it('dit que le navigateur ne prend pas en charge le push, sans proposer de l’activer', async () => {
        delete window.Notification

        const wrapper = monter({ hasPushSubscription: false })

        expect(wrapper.text()).toContain('Ton navigateur ne prend pas en charge les notifications push.')
        expect(wrapper.find('[dusk="enable-push"]').exists()).toBe(false)

        wrapper.unmount()
    })

    it('dit que le service n’est pas configuré quand le serveur ne donne pas de clé', () => {
        page.props.vapidPublicKey = undefined

        const wrapper = monter({ hasPushSubscription: false })

        expect(wrapper.text()).toContain("Le service de notifications n'est pas encore configuré sur le serveur.")
        expect(wrapper.find('[dusk="enable-push"]').exists()).toBe(false)

        wrapper.unmount()
    })
})
