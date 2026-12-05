import { describe, it, expect, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'

import Modal from '@/Components/UI/Modal.vue'

/** jsdom n'implémente pas <dialog> : showModal() et close() posent seulement `open`. */
beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true
    }
    HTMLDialogElement.prototype.close = function close() {
        this.open = false
    }
})

const monterLaModale = (props = {}) => {
    const avant = document.querySelectorAll('dialog').length
    const wrapper = mount(Modal, {
        props: { show: true, ...props },
        slots: { default: '<p>Contenu</p>' },
        attachTo: document.body,
    })

    wrapper.dialog = document.querySelectorAll('dialog')[avant]

    return wrapper
}

/** Une demande de fermeture du navigateur (Échap), que la page peut refuser. */
const demanderLaFermeture = (wrapper) => {
    const demande = new Event('cancel', { cancelable: true })
    wrapper.dialog.dispatchEvent(demande)

    return demande
}

describe('la demande de fermeture du navigateur', () => {
    it('laisse la fermeture partir et la signale à la page', () => {
        const wrapper = monterLaModale()
        const demande = demanderLaFermeture(wrapper)

        expect(demande.defaultPrevented).toBe(false)
        expect(wrapper.emitted('annuler')[0][0]).toBe(demande)

        wrapper.unmount()
    })

    it('est refusée quand la modale ne se ferme pas, et la page en est quand même avertie', () => {
        const wrapper = monterLaModale({ closeable: false })
        const demande = demanderLaFermeture(wrapper)

        expect(demande.defaultPrevented).toBe(true)
        expect(wrapper.emitted('annuler')[0][0]).toBe(demande)

        wrapper.unmount()
    })
})

describe('le clic sur le fond', () => {
    const cliquerSurLeFond = (wrapper) => wrapper.dialog.querySelector('.inset-0.transform').click()

    it('demande la fermeture', () => {
        const wrapper = monterLaModale()

        cliquerSurLeFond(wrapper)

        expect(wrapper.emitted('close')).toHaveLength(1)

        wrapper.unmount()
    })

    it('ne demande rien quand la modale ne se ferme pas', () => {
        const wrapper = monterLaModale({ closeable: false })

        cliquerSurLeFond(wrapper)

        expect(wrapper.emitted('close')).toBeUndefined()

        wrapper.unmount()
    })
})
