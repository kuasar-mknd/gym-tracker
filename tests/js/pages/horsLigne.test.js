import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'

const { page, attendreLaReponse } = vi.hoisted(() => ({
    page: { props: {} },
    attendreLaReponse: vi.fn(() => Promise.resolve()),
}))

vi.mock('@inertiajs/vue3', async () => {
    const { reactive: reactif } = await import('vue')

    return {
        Head: { template: '<div />' },
        Link: { props: ['href'], template: '<a :href="href"><slot /></a>' },
        usePage: () => reactif(page),
    }
})

vi.mock('@/Utils/messagesDuWorker', () => ({ attendreLaReponse }))

import HorsLigne from '@/Pages/HorsLigne.vue'
import { dateAvecJour, heureCourte } from '@/Utils/date'
import { PAGES_GARDEES } from '@/Utils/pagesGardees'
import { passesSlot } from './pageStubs'

/*
 * La page que la coquille hors ligne monte à une adresse sans copie (#2048,
 * partie F) : ce qui s'ouvre sans réseau, nommé et daté, chaque entrée un
 * lien vers sa copie, et « Attendre la réponse » quand le worker l'a servie au
 * délai.
 */

const COPIE_DU = Date.UTC(2026, 9, 19, 16, 4)

const PAGES = [
    { chemin: '/dashboard', composant: 'Dashboard', copieDu: COPIE_DU, enCours: false },
    { chemin: '/workouts/12', composant: 'Workouts/Show', copieDu: COPIE_DU, enCours: true },
    { chemin: '/workouts/9', composant: 'Workouts/Show', copieDu: COPIE_DU, enCours: false },
    { chemin: '/tools/interval-timer', composant: 'Tools/IntervalTimer', copieDu: COPIE_DU, enCours: false },
    // Gardée depuis #2049, pour lancer un modèle sans réseau.
    { chemin: '/templates', composant: 'Workouts/Templates/Index', copieDu: COPIE_DU, enCours: false },
]

/**
 * La page, marquée comme une copie servie pour `raison`.
 *
 * @param {string} raison
 */
const monter = (raison) => {
    page.props = reactive({ horsLigne: { copieDu: COPIE_DU, raison, datesDesProps: {} } })

    return mount(HorsLigne, {
        props: { pagesSansReseau: PAGES },
        global: { stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot } },
    })
}

describe('la page HorsLigne', () => {
    it('nomme chaque page gardée, sans jamais afficher le nom brut de son composant', () => {
        page.props = reactive({ horsLigne: { copieDu: COPIE_DU, raison: 'reseau', datesDesProps: {} } })
        const pagesSansReseau = PAGES_GARDEES.map(({ composant, chemin }) => ({
            chemin,
            composant,
            copieDu: COPIE_DU,
            enCours: false,
        }))
        const wrapper = mount(HorsLigne, {
            props: { pagesSansReseau },
            global: { stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot } },
        })
        const noms = wrapper.findAll('[dusk="page-sans-reseau"] span:first-child').map((nom) => nom.text())

        expect(noms).toHaveLength(PAGES_GARDEES.length)
        for (const { composant } of PAGES_GARDEES) {
            expect(noms, composant).not.toContain(composant)
        }
        expect(noms).toContain('Progrès')
    })

    it('garde le nom du composant pour une page que la liste des noms ne connaît pas encore', () => {
        page.props = reactive({ horsLigne: { copieDu: COPIE_DU, raison: 'reseau', datesDesProps: {} } })
        const wrapper = mount(HorsLigne, {
            props: { pagesSansReseau: [{ chemin: '/nouveau', composant: 'Nouveau/Index', copieDu: COPIE_DU }] },
            global: { stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot } },
        })

        expect(wrapper.find('[dusk="page-sans-reseau"] span:first-child').text()).toBe('Nouveau/Index')
    })

    it('dit que la page n’est pas disponible, et liste ce qui s’ouvre sans réseau, nommé et daté', () => {
        const wrapper = monter('reseau')
        const date = new Date(COPIE_DU)

        expect(wrapper.find('h2').text()).toBe("Cette page n'est pas disponible sans réseau")
        expect(wrapper.findAll('[dusk="page-sans-reseau"]').map((lien) => lien.attributes('href'))).toEqual([
            '/dashboard',
            '/workouts/12',
            '/workouts/9',
            '/tools/interval-timer',
            '/templates',
        ])
        expect(wrapper.findAll('[dusk="page-sans-reseau"] span:first-child').map((nom) => nom.text())).toEqual([
            'Accueil',
            'Séance en cours',
            'Séance terminée',
            "Minuteur d'intervalle",
            'Modèles',
        ])
        expect(wrapper.find('[dusk="page-sans-reseau"] span:last-child').text()).toBe(
            `copie du ${dateAvecJour(date)} à ${heureCourte(date)}`,
        )
    })

    it('dit qu’aucune page n’est gardée plutôt que de laisser une liste vide (#2355)', () => {
        page.props = reactive({ horsLigne: { copieDu: COPIE_DU, raison: 'reseau', datesDesProps: {} } })
        const wrapper = mount(HorsLigne, {
            props: { pagesSansReseau: [] },
            global: { stubs: { AuthenticatedLayout: passesSlot, GlassCard: passesSlot } },
        })

        expect(wrapper.find('ul').exists()).toBe(false)
        expect(wrapper.text()).toContain('Aucune page gardée pour le moment')
    })

    it('sans réseau, ne propose pas d’attendre la réponse', () => {
        const wrapper = monter('reseau')

        expect(wrapper.find('[dusk="attendre-la-reponse"]').exists()).toBe(false)
    })

    /*
     * Servie au délai : le serveur répond peut-être, lentement. Le worker lève
     * le délai de l'adresse pendant une minute, puis la page se recharge.
     */
    it('servie au délai, propose d’attendre la réponse, une fois', async () => {
        const wrapper = monter('lent')
        const bouton = wrapper.find('[dusk="attendre-la-reponse"]')

        expect(bouton.text()).toBe('Attendre la réponse')
        expect(wrapper.text()).toContain("Réseau lent, et l'appareil n'en garde pas de copie.")

        await bouton.trigger('click')

        expect(attendreLaReponse).toHaveBeenCalledTimes(1)
        expect(bouton.attributes('disabled')).toBeDefined()
    })
})
