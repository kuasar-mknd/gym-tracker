import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const haptics = vi.hoisted(() => ({ triggerHaptic: vi.fn() }))
vi.mock('@/composables/useHaptics', () => haptics)

vi.mock('@inertiajs/vue3', () => ({
    useForm: (fields) => {
        const form = { ...fields, errors: {}, processing: false }
        form.clearErrors = () => {
            form.errors = {}
        }
        form.setError = (field, message) => {
            form.errors = { ...form.errors, [field]: message }
        }
        return form
    },
}))

import AjoutDExerciceModal from '@/Components/Workout/AjoutDExerciceModal.vue'
import { chargerSyncService, naviguer, poserLaPage, retirerLesEcouteursDuService } from '../utils/fileHorsLigne'

const bibliotheque = [
    { id: 1, name: 'Développé couché', category: 'Pectoraux' },
    { id: 2, name: 'Squat', category: 'Jambes' },
]

const monter = (props = {}, Modale = AjoutDExerciceModal) =>
    mount(Modale, {
        props: { show: true, exercises: bibliotheque, ...props },
        global: {
            stubs: {
                Modal: {
                    name: 'Modal',
                    template: '<div><slot /></div>',
                    props: ['show', 'closeable'],
                    emits: ['close'],
                },
            },
        },
        attachTo: document.body,
    })

/** Les noms des exercices proposés, sans l'icône de la ligne. */
const noms = (wrapper) => wrapper.findAll('[dusk^="select-exercise-"]').map((b) => b.get('span').text())

beforeEach(() => {
    localStorage.clear()
    globalThis.route = (nom) => `/${nom}`
    document.body.innerHTML = '<meta name="csrf-token" content="jeton" />'
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    retirerLesEcouteursDuService()
    poserLaPage(null)
})

describe('le tiroir « Ajouter un exercice »', () => {
    it('propose « Créer » en première ligne même quand la recherche trouve des exercices (#tiroir)', async () => {
        const wrapper = monter()

        expect(wrapper.get('[dusk="quick-create-exercise"]').text()).toContain('Créer un exercice')

        await wrapper.get('#search-workout-exercise').setValue('dév')

        expect(noms(wrapper)).toEqual(['Développé couché'])
        expect(wrapper.get('[dusk="quick-create-exercise"]').text()).toContain('Créer « dév »')

        await wrapper.get('[dusk="quick-create-exercise"]').trigger('click')

        expect(wrapper.vm.showCreateForm).toBe(true)
        expect(wrapper.vm.createExerciseForm.name).toBe('dév')
    })

    it('groupe les exercices par catégorie, dans l’ordre de la charte', () => {
        const wrapper = monter({
            exercises: [
                { id: 3, name: 'Tractions', category: 'Dos' },
                { id: 2, name: 'Squat', category: 'Jambes' },
                { id: 1, name: 'Développé couché', category: 'Pectoraux' },
                { id: 4, name: 'Pompes', category: 'Pectoraux' },
                { id: 5, name: 'Planche', category: null },
            ],
        })

        expect(wrapper.findAll('section[aria-label]').map((groupe) => groupe.attributes('aria-label'))).toEqual([
            'Pectoraux',
            'Dos',
            'Jambes',
            'Autres',
        ])
        expect(noms(wrapper)).toEqual(['Développé couché', 'Pompes', 'Tractions', 'Squat', 'Planche'])
    })

    it('range après les catégories de la charte celles qu’elle ne connaît pas, par ordre alphabétique, en couleur neutre', async () => {
        const wrapper = monter({
            exercises: [
                { id: 1, name: 'Développé couché', category: 'Pectoraux' },
                { id: 2, name: 'Posture', category: 'Yoga' },
                { id: 3, name: 'Coup droit', category: 'Aïkido' },
            ],
        })

        expect(wrapper.findAll('section[aria-label]').map((groupe) => groupe.attributes('aria-label'))).toEqual([
            'Pectoraux',
            'Aïkido',
            'Yoga',
        ])

        await wrapper.get('[dusk="categorie-Yoga"]').trigger('click')

        expect(wrapper.get('[dusk="categorie-Yoga"]').classes()).toContain('category-fill-other')
    })

    it('revient à toutes les catégories par la pastille « Tous »', async () => {
        const wrapper = monter()

        await wrapper.get('[dusk="categorie-Jambes"]').trigger('click')
        expect(noms(wrapper)).toEqual(['Squat'])

        await wrapper.get('[dusk="categorie-tous"]').trigger('click')

        expect(noms(wrapper)).toEqual(['Développé couché', 'Squat'])
    })

    it('dit qu’aucun exercice ne correspond au filtre quand la bibliothèque a changé sous la catégorie choisie', async () => {
        const wrapper = monter()

        await wrapper.get('[dusk="categorie-Jambes"]').trigger('click')
        await wrapper.setProps({ exercises: [{ id: 1, name: 'Développé couché', category: 'Pectoraux' }] })

        expect(noms(wrapper)).toEqual([])
        expect(wrapper.text()).toContain('Aucun résultat pour ce filtre')
    })

    it('filtre par pastille de catégorie, et crée dans la catégorie retenue', async () => {
        const wrapper = monter()

        await wrapper.get('[dusk="categorie-Jambes"]').trigger('click')

        expect(noms(wrapper)).toEqual(['Squat'])

        await wrapper.get('[dusk="quick-create-exercise"]').trigger('click')

        expect(wrapper.vm.createExerciseForm.category).toBe('Jambes')
    })

    it('se ferme par son bouton « Fermer » et remet la catégorie à « Tous »', async () => {
        const wrapper = monter()

        await wrapper.get('[dusk="categorie-Jambes"]').trigger('click')
        await wrapper.get('[dusk="fermer-ajout-exercice"]').trigger('click')

        expect(wrapper.emitted('close')).toHaveLength(1)
        expect(wrapper.vm.categorie).toBe('all')
    })
})

describe('choisir un exercice', () => {
    it('trouve un exercice sans tenir compte des accents ni de la casse', async () => {
        const wrapper = monter()

        await wrapper.get('#search-workout-exercise').setValue('DEVELOPPE')

        expect(noms(wrapper)).toEqual(['Développé couché'])
        expect(wrapper.find('[dusk="quick-create-exercise"]').exists()).toBe(true)

        await wrapper.get('#search-workout-exercise').setValue('développé')

        expect(wrapper.findAll('[dusk^="select-exercise-"]')).toHaveLength(1)
    })

    it('dit qu’il n’y a aucun exercice quand la bibliothèque est vide, et propose d’en créer un', async () => {
        const wrapper = monter({ exercises: [] })

        expect(wrapper.text()).toContain('Aucun exercice, crée le premier')

        await wrapper.get('[data-testid="empty-create-exercise"]').trigger('click')

        expect(wrapper.vm.showCreateForm).toBe(true)
    })

    it('avec une bibliothèque vide et une recherche, ne propose que « Créer » et non l’état vide', async () => {
        const wrapper = monter({ exercises: [] })

        await wrapper.get('#search-workout-exercise').setValue('Squat')

        expect(wrapper.text()).not.toContain('Aucun exercice, crée le premier')
        expect(wrapper.findAll('[dusk="quick-create-exercise"]')).toHaveLength(1)
    })

    it('ne propose pas de créer « » quand la recherche n’est faite que d’espaces', async () => {
        const wrapper = monter({ exercises: [] })

        await wrapper.get('#search-workout-exercise').setValue('   ')

        expect(wrapper.find('[dusk="quick-create-exercise"]').exists()).toBe(false)
        expect(wrapper.text()).toContain('Aucun exercice, crée le premier')
    })

    it('crée l’exercice sous le nom tapé, sans les espaces autour', async () => {
        const wrapper = monter({ exercises: [] })

        await wrapper.get('#search-workout-exercise').setValue('  Squat bulgare ')

        expect(wrapper.get('[dusk="quick-create-exercise"]').text()).toContain('Créer « Squat bulgare »')

        await wrapper.get('[dusk="quick-create-exercise"]').trigger('click')

        expect(wrapper.vm.createExerciseForm.name).toBe('Squat bulgare')
    })

    it('ne montre pas l’état vide quand la bibliothèque contient des exercices', () => {
        expect(monter().text()).not.toContain('Aucun exercice, crée le premier')
    })

    it('filtre la bibliothèque sur la recherche, et se souvient de la recherche', async () => {
        const wrapper = monter()

        await wrapper.get('#search-workout-exercise').setValue('squ')

        expect(noms(wrapper)).toEqual(['Squat'])
        expect(JSON.parse(localStorage.getItem('gymtracker_add_exercise_search'))).toMatchObject({ texte: 'squ' })
        wrapper.unmount()

        expect(monter().vm.searchQuery).toBe('squ')
    })

    /*
     * La recherche survivait à une session fermée par le serveur (expirée,
     * mot de passe changé ailleurs), que la déconnexion n'efface pas : le
     * compte suivant ouvrait la fenêtre sur ce que le précédent avait cherché
     * (#2050). Elle est rangée avec son compte.
     */
    it('ne rend la recherche qu’au compte qui l’a tapée, et l’efface pour un autre', async () => {
        await chargerSyncService({ compte: 1 })
        const { default: Modale } = await import('@/Components/Workout/AjoutDExerciceModal.vue')
        const sousA = monter({}, Modale)
        await sousA.get('#search-workout-exercise').setValue('Hip thrust')
        sousA.unmount()

        expect(JSON.parse(localStorage.getItem('gymtracker_add_exercise_search'))).toEqual({
            compte: '1',
            texte: 'Hip thrust',
        })
        expect(monter({}, Modale).vm.searchQuery).toBe('Hip thrust')

        // Le serveur ferme la session de A, puis B se connecte sur la même page.
        naviguer(null)
        naviguer(2)
        const sousB = monter({}, Modale)

        expect(sousB.vm.searchQuery).toBe('')
        expect(localStorage.getItem('gymtracker_add_exercise_search')).toBeNull()
    })

    it('efface la recherche qu’une version précédente gardait sans son compte', async () => {
        localStorage.setItem('gymtracker_add_exercise_search', 'Squat')
        await chargerSyncService({ compte: 1 })
        const { default: Modale } = await import('@/Components/Workout/AjoutDExerciceModal.vue')

        expect(monter({}, Modale).vm.searchQuery).toBe('')
        expect(localStorage.getItem('gymtracker_add_exercise_search')).toBeNull()
    })

    /*
     * La recherche passe par `Utils/rechercheDExercice`, que la déconnexion
     * efface (#2050). Un stockage refusé (navigation privée, quota) levait à
     * l'ouverture de la fenêtre et à chaque frappe.
     */
    it('s’ouvre et cherche quand le stockage refuse, sans rien garder', async () => {
        const refuser = () => {
            throw new DOMException('bloqué', 'SecurityError')
        }
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuser)
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuser)

        const wrapper = monter()
        await wrapper.get('#search-workout-exercise').setValue('squ')

        expect(noms(wrapper)).toEqual(['Squat'])
        wrapper.unmount()
    })

    it('rend l’exercice choisi au parent et oublie la recherche', async () => {
        const wrapper = monter()
        await wrapper.get('#search-workout-exercise').setValue('dév')

        await wrapper.get('[dusk="select-exercise-1"]').trigger('click')

        expect(wrapper.emitted('add')).toEqual([[1]])
        expect(wrapper.vm.searchQuery).toBe('')
        wrapper.unmount()
    })

    it('propose de créer ce que la recherche ne trouve pas, avec ce nom pré-rempli', async () => {
        const wrapper = monter()
        await wrapper.get('#search-workout-exercise').setValue('Rowing')

        await wrapper.get('[dusk="quick-create-exercise"]').trigger('click')

        expect(wrapper.vm.showCreateForm).toBe(true)
        expect(wrapper.vm.createExerciseForm.name).toBe('Rowing')
        expect(wrapper.find('[dusk="new-exercise-name"]').exists()).toBe(true)
        wrapper.unmount()
    })

    it('se ferme en rendant sa recherche et son formulaire', async () => {
        const wrapper = monter()
        await wrapper.get('#search-workout-exercise').setValue('x')
        wrapper.vm.quickCreate()

        wrapper.vm.fermer()
        await wrapper.vm.$nextTick()

        expect(wrapper.emitted('close')).toHaveLength(1)
        expect(wrapper.vm.searchQuery).toBe('')
        expect(wrapper.vm.showCreateForm).toBe(false)
        wrapper.unmount()
    })
})

describe('créer un exercice sur le champ', () => {
    it('envoie le formulaire, rend l’exercice créé puis le choisit', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ exercise: { id: 9, name: 'Rowing', category: 'Dos' } }),
        })
        const wrapper = monter()
        wrapper.vm.createExerciseForm.name = 'Rowing'

        await wrapper.vm.createAndAddExercise()
        await flushPromises()

        expect(globalThis.fetch).toHaveBeenCalledWith(
            '/exercises.store',
            expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-CSRF-TOKEN': 'jeton' }) }),
        )
        expect(wrapper.emitted('created')).toEqual([[{ id: 9, name: 'Rowing', category: 'Dos' }]])
        expect(wrapper.emitted('add')).toEqual([[9]])
        expect(wrapper.vm.showCreateForm).toBe(false)
        expect(wrapper.vm.createExerciseForm.processing).toBe(false)
        wrapper.unmount()
    })

    it('envoie le type et la catégorie choisis, pas les valeurs par défaut', async () => {
        const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({ exercise: { id: 9, name: 'Rowing Haltère', category: 'Dos' } }),
        })
        const wrapper = monter()
        wrapper.vm.createExerciseForm.name = 'Rowing Haltère'
        wrapper.vm.createExerciseForm.type = 'cardio'
        wrapper.vm.createExerciseForm.category = 'Dos'

        await wrapper.vm.createAndAddExercise()

        expect(JSON.parse(spy.mock.calls[0][1].body)).toEqual({
            name: 'Rowing Haltère',
            type: 'cardio',
            category: 'Dos',
        })
        wrapper.unmount()
    })

    it('ne se fige pas sur un refus qui ne nomme aucun champ', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: false,
            status: 422,
            json: async () => ({ message: 'Requête invalide.' }),
        })
        const wrapper = monter()

        await wrapper.vm.createAndAddExercise()

        expect(wrapper.vm.createExerciseForm.errors).toEqual({})
        expect(wrapper.vm.createExerciseForm.processing).toBe(false)
        expect(wrapper.emitted('created')).toBeUndefined()
        wrapper.unmount()
    })

    it('affiche les erreurs de validation du serveur au lieu de se taire', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: false,
            status: 422,
            json: async () => ({ errors: { name: ['Ce nom existe déjà.', 'autre'] } }),
        })
        const wrapper = monter()

        await wrapper.vm.createAndAddExercise()

        expect(wrapper.vm.createExerciseForm.errors.name).toBe('Ce nom existe déjà.')
        expect(wrapper.emitted('created')).toBeUndefined()
        expect(haptics.triggerHaptic).toHaveBeenCalledWith('error')
        wrapper.unmount()
    })

    it('montre le refus du type et de la catégorie sous leur champ, et non nulle part (#2355)', async () => {
        const wrapper = monter()

        wrapper.vm.createExerciseForm.setError('type', 'Le type choisi est invalide.')
        wrapper.vm.createExerciseForm.setError('category', 'La catégorie choisie est invalide.')
        wrapper.vm.showCreateForm = true
        await flushPromises()

        const type = wrapper.get('[dusk="new-exercise-type"]')
        const categorie = wrapper.get('[dusk="new-exercise-category"]')

        expect(type.attributes('aria-invalid')).toBe('true')
        expect(categorie.attributes('aria-invalid')).toBe('true')
        expect(wrapper.text()).toContain('Le type choisi est invalide.')
        expect(wrapper.text()).toContain('La catégorie choisie est invalide.')
        wrapper.unmount()
    })

    it('dit qu’un autre échec du serveur est passager, et qu’une panne réseau est une panne réseau', async () => {
        const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const wrapper = monter()

        await wrapper.vm.createAndAddExercise()
        expect(wrapper.vm.createExerciseForm.errors.name).toBe('La création a échoué. Réessaie dans un instant.')

        spy.mockRejectedValue(new Error('hors ligne'))
        await wrapper.vm.createAndAddExercise()
        expect(wrapper.vm.createExerciseForm.errors.name).toBe('Connexion impossible. Vérifie ta connexion réseau.')
        expect(wrapper.vm.createExerciseForm.processing).toBe(false)
        wrapper.unmount()
    })

    it('n’envoie qu’une création à la fois', async () => {
        const spy = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}))
        const wrapper = monter()

        wrapper.vm.createAndAddExercise()
        await wrapper.vm.createAndAddExercise()

        expect(spy).toHaveBeenCalledTimes(1)
        wrapper.unmount()
    })

    it('n’ajoute pas à la séance un exercice créé après le retour à la liste', async () => {
        let repondre
        vi.spyOn(globalThis, 'fetch').mockReturnValue(
            new Promise((resolu) => {
                repondre = () => resolu({ ok: true, json: async () => ({ exercise: { id: 9, name: 'Rowing' } }) })
            }),
        )
        const wrapper = monter()

        wrapper.vm.showCreateForm = true
        await wrapper.vm.$nextTick()
        wrapper.vm.createAndAddExercise()
        await wrapper.get('button[aria-label="Retour à la liste"]').trigger('click')
        repondre()
        await flushPromises()

        expect(wrapper.emitted('created')).toHaveLength(1)
        expect(wrapper.emitted('add')).toBeUndefined()
        wrapper.unmount()
    })

    it('demande le nom, et Échap dans le formulaire revient à la liste, et le fond ferme le tiroir', async () => {
        const wrapper = monter()

        wrapper.vm.showCreateForm = true
        await wrapper.vm.$nextTick()
        expect(wrapper.get('[dusk="new-exercise-name"]').attributes('required')).toBeDefined()

        // La demande native d'annulation, d'où que parte Échap : la refuser garde le dialogue ouvert.
        const echap = new Event('cancel', { cancelable: true })

        wrapper.findComponent({ name: 'Modal' }).vm.$emit('annuler', echap)
        await wrapper.vm.$nextTick()

        expect(echap.defaultPrevented).toBe(true)

        expect(wrapper.vm.showCreateForm).toBe(false)
        // Le fond et la poignée, eux, ferment le tiroir depuis le formulaire.
        wrapper.vm.showCreateForm = true
        wrapper.findComponent({ name: 'Modal' }).vm.$emit('close')
        await wrapper.vm.$nextTick()

        expect(wrapper.emitted('close')).toHaveLength(1)
        expect(wrapper.vm.showCreateForm).toBe(false)
        wrapper.unmount()
    })

    it('ne montre pas le refus tardif d’une création quittée', async () => {
        let refuser
        vi.spyOn(globalThis, 'fetch').mockReturnValue(
            new Promise((resolu) => {
                refuser = () => resolu({ ok: false, status: 500 })
            }),
        )
        const wrapper = monter()

        wrapper.vm.showCreateForm = true
        await wrapper.vm.$nextTick()
        wrapper.vm.createAndAddExercise()
        await wrapper.get('button[aria-label="Retour à la liste"]').trigger('click')
        refuser()
        await flushPromises()

        expect(wrapper.vm.createExerciseForm.errors).toEqual({})
        expect(haptics.triggerHaptic).not.toHaveBeenCalled()
        expect(wrapper.vm.createExerciseForm.processing).toBe(false)
        wrapper.unmount()
    })

    it('laisse Échap fermer le dialogue depuis la liste', async () => {
        const wrapper = monter()
        const echap = new Event('cancel', { cancelable: true })

        wrapper.findComponent({ name: 'Modal' }).vm.$emit('annuler', echap)

        expect(echap.defaultPrevented).toBe(false)
        wrapper.unmount()
    })

    it('ne montre pas l’échec tardif d’une création quittée, et rend le bouton à la réponse', async () => {
        let echouer
        vi.spyOn(globalThis, 'fetch').mockReturnValue(
            new Promise((_, rejet) => {
                echouer = () => rejet(new Error('réseau'))
            }),
        )
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const wrapper = monter()

        wrapper.vm.showCreateForm = true
        await wrapper.vm.$nextTick()
        wrapper.vm.createAndAddExercise()
        await wrapper.get('button[aria-label="Retour à la liste"]').trigger('click')

        // Un seul envoi à la fois : le bouton attend la réponse en vol, qu'on soit revenu à la liste ou non.
        expect(wrapper.vm.createExerciseForm.processing).toBe(true)

        echouer()
        await flushPromises()

        expect(wrapper.vm.createExerciseForm.errors.name).toBeUndefined()
        expect(wrapper.vm.createExerciseForm.processing).toBe(false)
        wrapper.unmount()
    })
})
