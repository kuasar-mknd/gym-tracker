import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'

const formPut = vi.fn()
const formPatch = vi.fn()

/**
 * The two profile partials are where a failed save has to put the cursor back.
 * `UpdatePasswordForm` decides, from the errors it got, which of the three boxes
 * to empty and which one to focus — and both halves of that are invisible to a
 * test that only checks the request went out.
 *
 * `useForm` is therefore reactive and its `reset` restores initial values the
 * way Inertia's does, so a partial reset and a full one look different. The
 * inputs are the real `GlassInput`, because the focus call the partial makes
 * goes through the component's exposed `focus()` down to the actual element.
 */
let currentPage = { props: { auth: { user: {} } } }
let openRequest = null

vi.mock('@inertiajs/vue3', async () => {
    const { reactive } = await vi.importActual('vue')

    return {
        Head: { template: '<div />' },
        Link: {
            name: 'Link',
            props: {
                href: { type: String, default: '' },
                method: { type: String, default: 'get' },
                onNetworkError: { type: Function, default: undefined },
            },
            template: '<a :href="href" :data-method="method"><slot /></a>',
        },
        usePage: () => currentPage,
        useForm: (data) => {
            const initial = structuredClone(data)

            const start =
                (recorder) =>
                (...args) => {
                    form.processing = true
                    openRequest = form

                    return recorder(...args)
                }

            const form = reactive({
                ...data,
                errors: {},
                processing: false,
                recentlySuccessful: false,
                put: start(formPut),
                patch: start(formPatch),
                reset: (...fields) => {
                    const targets = fields.length > 0 ? fields : Object.keys(initial)
                    targets.forEach((field) => {
                        form[field] = initial[field]
                    })
                },
            })

            return form
        },
    }
})

/** La retransmission se teste dans useAbonnementPush.test.js ; ici, seulement l'appel. */
const retransmettreLAbonnementPush = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useAbonnementPush', () => ({ retransmettreLAbonnementPush }))

import UpdatePasswordForm from '@/Pages/Profile/Partials/UpdatePasswordForm.vue'
import UpdateProfileInformationForm from '@/Pages/Profile/Partials/UpdateProfileInformationForm.vue'
import DeleteUserForm from '@/Pages/Profile/Partials/DeleteUserForm.vue'
import ProfileEdit from '@/Pages/Profile/Edit.vue'
import { layoutStub, passesSlot } from './pageStubs'
import { ECRITURE_NON_CONFIRMEE, ENVOI_DU_LIEN_NON_CONFIRME } from '@/Utils/visitesHorsLigne'
import { annoncesPendant } from '../utils/annoncesSansReseau'

beforeAll(() => {
    globalThis.route = (name) => `/${name}`
})

beforeEach(() => {
    vi.clearAllMocks()
    openRequest = null
    currentPage = { props: { auth: { user: {} } } }
})

const mountPartial = (component, props = {}) =>
    mount(component, {
        props,
        attachTo: document.body,
        global: {
            directives: { press: {} },
            mocks: { route: globalThis.route },
            stubs: { GlassCard: passesSlot },
        },
    })

const submit = async (wrapper) => {
    await wrapper.find('form').trigger('submit')
}

const settleRequest = async () => {
    openRequest.processing = false
    await nextTick()
}

/** The label above the input that currently holds the cursor. */
const focusedFieldLabel = (wrapper) =>
    wrapper
        .findAll('label')
        .find((label) => label.attributes('for') === document.activeElement?.id)
        ?.text()

/**
 * Types into the box sitting under a given label, so the field is identified the
 * way a user identifies it rather than by its position in the form.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 * @param {string} labelText - The visible label, without its required asterisk.
 * @param {string} value - What to type.
 * @returns {Promise<void>}
 */
const typeInto = async (wrapper, labelText, value) => {
    const label = wrapper.findAll('label').find((candidate) => candidate.text().replace(/\s*\*$/, '') === labelText)

    await wrapper.find(`#${label.attributes('for')}`).setValue(value)
}

describe('UpdatePasswordForm', () => {
    it('nomme ses trois champs de mot de passe, que les gestionnaires reconnaissent', () => {
        const wrapper = mountPartial(UpdatePasswordForm)

        expect(wrapper.findAll('input[type="password"]').map((champ) => champ.attributes('name'))).toEqual([
            'current_password',
            'password',
            'password_confirmation',
        ])
    })

    const filled = () => {
        const wrapper = mountPartial(UpdatePasswordForm)
        Object.assign(wrapper.vm.form, {
            current_password: 'ancien',
            password: 'nouveau',
            password_confirmation: 'nouveau-bis',
        })

        return wrapper
    }

    const fields = (wrapper) => [
        wrapper.vm.form.current_password,
        wrapper.vm.form.password,
        wrapper.vm.form.password_confirmation,
    ]

    it('range chacun des trois mots de passe sous sa propre étiquette', async () => {
        const wrapper = mountPartial(UpdatePasswordForm)

        await typeInto(wrapper, 'Mot de passe actuel', 'ancien')
        await typeInto(wrapper, 'Nouveau mot de passe', 'nouveau')
        await typeInto(wrapper, 'Confirmer le mot de passe', 'nouveau-bis')

        // Three boxes that look alike: the current one bound to the new one
        // would send the old password up as the replacement, and the form would
        // still look correctly filled in on screen.
        expect(fields(wrapper)).toEqual(['ancien', 'nouveau', 'nouveau-bis'])
    })

    it('met à jour par PUT, en gardant la position dans la page', async () => {
        const wrapper = filled()

        await submit(wrapper)

        // The partial sits halfway down a long settings page; without
        // preserveScroll a save throws the user back to the top of it.
        expect(formPut.mock.calls[0][0]).toBe('/password.update')
        expect(formPut.mock.calls[0][1].preserveScroll).toBe(true)
    })

    it('vide les trois champs après un enregistrement réussi', async () => {
        const wrapper = filled()

        await submit(wrapper)
        formPut.mock.calls[0][1].onSuccess()
        await nextTick()

        expect(fields(wrapper)).toEqual(['', '', ''])
    })

    it('rend au serveur l’abonnement push de cet appareil une fois le mot de passe changé, et seulement alors', async () => {
        currentPage = { props: { auth: { user: { id: 42 } } } }
        const wrapper = filled()
        wrapper.vm.form.errors = { current_password: 'Incorrect.' }

        await submit(wrapper)
        formPut.mock.calls[0][1].onError()

        // Refusé : le serveur n'a rien retiré.
        expect(retransmettreLAbonnementPush).not.toHaveBeenCalled()

        wrapper.vm.form.errors = {}
        await submit(wrapper)
        formPut.mock.calls[1][1].onSuccess()

        // Accepté : le serveur a retiré tous les abonnements du compte, celui
        // de cet appareil compris, qui garde sa session et le retransmet.
        expect(retransmettreLAbonnementPush).toHaveBeenCalledTimes(1)
        expect(retransmettreLAbonnementPush).toHaveBeenCalledWith(42)
    })

    it('sur un mot de passe refusé, ne vide que le nouveau et sa confirmation', async () => {
        const wrapper = filled()
        wrapper.vm.form.errors = { password: 'Trop court.' }

        await submit(wrapper)
        formPut.mock.calls[0][1].onError()
        await nextTick()

        // The current password was accepted; clearing it too makes the user
        // retype something the server never complained about.
        expect(fields(wrapper)).toEqual(['ancien', '', ''])
        expect(focusedFieldLabel(wrapper)).toBe('Nouveau mot de passe')
    })

    it('sur un mot de passe actuel refusé, ne vide que celui-là', async () => {
        const wrapper = filled()
        wrapper.vm.form.errors = { current_password: 'Incorrect.' }

        await submit(wrapper)
        formPut.mock.calls[0][1].onError()
        await nextTick()

        expect(fields(wrapper)).toEqual(['', 'nouveau', 'nouveau-bis'])
        expect(focusedFieldLabel(wrapper)).toBe('Mot de passe actuel')
    })

    it('ne vide rien quand l’échec ne porte sur aucun des deux', async () => {
        const wrapper = filled()
        wrapper.vm.form.errors = { autre: 'Requête refusée.' }

        await submit(wrapper)
        formPut.mock.calls[0][1].onError()
        await nextTick()

        // A handler that empties the boxes on any error at all costs the user
        // everything they typed over a rate limit or a dropped connection.
        expect(fields(wrapper)).toEqual(['ancien', 'nouveau', 'nouveau-bis'])
    })

    it('occupe le bouton tant que la requête est en vol, et le libère après', async () => {
        const wrapper = filled()
        const button = () => wrapper.find('[data-testid="update-password-button"]')

        expect(button().attributes('aria-busy')).toBe('false')

        await submit(wrapper)

        expect(button().attributes('aria-busy')).toBe('true')

        await settleRequest()

        expect(button().attributes('aria-busy')).toBe('false')
    })

    it('annonce « Enregistré » dans une région role="status" déjà présente avant le message (#2355)', async () => {
        const wrapper = filled()

        expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
        expect(wrapper.get('[role="status"]').text()).toBe('')

        wrapper.vm.form.recentlySuccessful = true
        await nextTick()

        expect(wrapper.get('[role="status"]').text()).toBe('Enregistré')
    })

    it('ne confirme l’enregistrement qu’une fois qu’il a eu lieu', async () => {
        const wrapper = filled()

        expect(wrapper.text()).not.toContain('Enregistré')

        wrapper.vm.form.recentlySuccessful = true
        await nextTick()

        expect(wrapper.text()).toContain('Enregistré')
    })

    /*
     * Un gestionnaire de mots de passe range le nouveau mot de passe sous le
     * champ `autocomplete="username"` du formulaire qu'il voit envoyer : sans
     * lui, il le rangeait sans savoir sous quel compte (#2076). Le champ porte
     * l'adresse du compte connecté, lue sur la page, caché à tous ; il n'est
     * pas envoyé (identifiantDuChangementDeMotDePasse.test.js le lit dans la
     * requête du vrai client d'Inertia).
     */
    describe('identifiant du compte pour les gestionnaires de mots de passe', () => {
        const signedIn = () => {
            currentPage = { props: { auth: { user: { id: 7, email: 'titulaire@example.org' } } } }
        }

        const identifiant = (wrapper) => wrapper.find('input[autocomplete="username"]')

        it('porte l’adresse du compte connecté, dans le formulaire, avant les trois mots de passe', () => {
            signedIn()
            const wrapper = mountPartial(UpdatePasswordForm)
            const champs = wrapper.findAll('form input').map((champ) => champ.attributes('autocomplete'))

            expect(identifiant(wrapper).element.value).toBe('titulaire@example.org')
            expect(identifiant(wrapper).attributes('type')).toBe('text')
            expect(champs).toEqual(['username', 'current-password', 'new-password', 'new-password'])
        })

        it('se cache à tous : hors de l’écran, de la tabulation et de l’arbre d’accessibilité, sans libellé à lire', () => {
            signedIn()
            const wrapper = mountPartial(UpdatePasswordForm)
            const libelles = wrapper.findAll('label').map((libelle) => libelle.text().replace(/\s*\*$/, ''))

            expect(identifiant(wrapper).element.hidden).toBe(true)
            expect(identifiant(wrapper).attributes('aria-hidden')).toBe('true')
            expect(libelles).toEqual(['Mot de passe actuel', 'Nouveau mot de passe', 'Confirmer le mot de passe'])
        })

        it('ne part pas avec le formulaire : ni nom, ni place dans les données envoyées', async () => {
            signedIn()
            const wrapper = filled()

            await submit(wrapper)

            expect(identifiant(wrapper).attributes('name')).toBeUndefined()
            expect([...new FormData(wrapper.find('form').element).values()]).not.toContain('titulaire@example.org')
            expect(Object.keys(openRequest)).not.toContain('email')
            expect(Object.values(openRequest)).not.toContain('titulaire@example.org')
        })

        it('suit l’adresse que la page déclare, sans prop à lui', () => {
            currentPage = { props: { auth: { user: { id: 7, email: 'nouvelle@example.org' } } } }
            const wrapper = mountPartial(UpdatePasswordForm)

            expect(identifiant(wrapper).element.value).toBe('nouvelle@example.org')
            // Ses deux props disent le fournisseur et si le lien parvient (#2104), aucune l'adresse.
            expect(Object.keys(wrapper.props())).toEqual([
                'fournisseurDeConnexion',
                'peutRecevoirLeLienDeReinitialisation',
            ])
            expect(Object.values(wrapper.props())).not.toContain('nouvelle@example.org')
        })
    })

    /*
     * Un compte ouvert par Google, GitHub ou Apple reçoit un mot de passe tiré
     * au hasard, que personne ne connaît : le formulaire qui demande le mot de
     * passe actuel lui dit comment en obtenir un, avec le même encadré que le
     * formulaire de l'adresse (#2104).
     */
    describe('compte relié à un fournisseur de connexion', () => {
        const aide = (wrapper) => wrapper.find('[data-testid="profile-social-password-help"]')

        beforeEach(() => {
            currentPage = { props: { auth: { user: { id: 7, email: 'camille@example.org' } } } }
        })

        it('dit comment obtenir un mot de passe, sous le mot de passe actuel', () => {
            const wrapper = mountPartial(UpdatePasswordForm, { fournisseurDeConnexion: 'Google' })

            expect(aide(wrapper).text()).toBe(
                'Ton compte est relié à Google. Si tu n’as jamais choisi de mot de passe, choisis-en un d’abord : déconnecte-toi, puis « Mot de passe oublié ? » sur la page de connexion. Le lien part à ton adresse actuelle, camille@example.org.',
            )
            // Dans le formulaire, sous le champ qu'il explique et avant le nouveau mot de passe.
            const encadre = aide(wrapper).element
            const champ = wrapper.find('input[autocomplete="current-password"]').element
            const nouveauMotDePasse = wrapper.find('input[autocomplete="new-password"]').element
            expect(champ.compareDocumentPosition(encadre) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
            expect(encadre.compareDocumentPosition(nouveauMotDePasse) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
            expect(wrapper.find('form').element.contains(encadre)).toBe(true)
        })

        it('ne promet aucun lien quand la messagerie n’écrit pas l’adresse, et renvoie à un administrateur', () => {
            currentPage = { props: { auth: { user: { id: 7, email: 'camille(salle)@example.org' } } } }
            const wrapper = mountPartial(UpdatePasswordForm, {
                fournisseurDeConnexion: 'Apple',
                peutRecevoirLeLienDeReinitialisation: false,
            })

            expect(aide(wrapper).text()).toBe(
                'Ton compte est relié à Apple. Si tu n’as jamais choisi de mot de passe, aucun lien ne peut t’en donner un : nous n’en envoyons pas à ton adresse actuelle, camille(salle)@example.org. Demande à un administrateur de l’application de la changer.',
            )
        })

        it('ne montre rien à un compte sans fournisseur', () => {
            const wrapper = mountPartial(UpdatePasswordForm)

            expect(aide(wrapper).exists()).toBe(false)
        })

        /*
         * Le refus du serveur porte le même chemin sous le champ
         * (`UpdatePasswordRequest`) : l'encadré s'efface plutôt que de le
         * répéter. Un refus qui ne vise que le nouveau mot de passe le laisse.
         */
        it('s’efface quand le refus du mot de passe actuel dit la même chose sous le champ', async () => {
            const wrapper = mountPartial(UpdatePasswordForm, { fournisseurDeConnexion: 'Google' })

            wrapper.vm.form.errors = { password: 'Le mot de passe doit contenir au moins 8 caractères.' }
            await nextTick()
            expect(aide(wrapper).exists()).toBe(true)

            wrapper.vm.form.errors = {
                current_password: 'Le mot de passe est incorrect. Ton compte est relié à Google. …',
            }
            await nextTick()
            expect(aide(wrapper).exists()).toBe(false)
        })
    })
})

describe('UpdateProfileInformationForm', () => {
    const signedInAs = (user) => {
        currentPage = { props: { auth: { user } } }
    }

    /**
     * Ce que `auth.user` porte réellement (`HandleInertiaRequests::getUserData()`) :
     * rien n'y dit si l'adresse est vérifiée. C'est la page qui le donne, par la
     * prop `adresseVerifiee`. Un `email_verified_at` ici faisait passer des cas
     * que la page réelle ne rendait jamais.
     */
    const sam = { name: 'Sam', email: 'sam@example.com' }

    const warning = "Ton adresse email n'est pas vérifiée."

    it('préremplit le formulaire avec le compte connecté', () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        expect(wrapper.find('input[type="text"]').element.value).toBe('Sam')
        expect(wrapper.find('input[type="email"]').element.value).toBe('sam@example.com')
    })

    it('range le nom et l’email dans leurs champs respectifs', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        await typeInto(wrapper, 'Nom', 'Samuel')
        await typeInto(wrapper, 'Email', 'nouveau@example.com')

        expect(wrapper.vm.form.name).toBe('Samuel')
        expect(wrapper.vm.form.email).toBe('nouveau@example.com')
    })

    it('enregistre par PATCH vers la route de profil', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)
        await submit(wrapper)

        expect(formPatch.mock.calls[0][0]).toBe('/profile.update')
    })

    it('n’avertit que si la vérification est exigée ET que l’email ne l’est pas', () => {
        signedInAs(sam)
        const asked = mountPartial(UpdateProfileInformationForm, { mustVerifyEmail: true, adresseVerifiee: false })
        const notAsked = mountPartial(UpdateProfileInformationForm, { mustVerifyEmail: false, adresseVerifiee: false })
        const alreadyVerified = mountPartial(UpdateProfileInformationForm, {
            mustVerifyEmail: true,
            adresseVerifiee: true,
        })

        // Both halves matter: on either one alone the banner shows up for people
        // who have nothing left to do, or hides from the people who do.
        expect(asked.text()).toContain(warning)
        expect(notAsked.text()).not.toContain(warning)
        expect(alreadyVerified.text()).not.toContain(warning)
    })

    it('renvoie l’email de vérification en POST', () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm, { mustVerifyEmail: true })
        const resend = wrapper.find('a[href="/verification.send"]')

        expect(resend.attributes('data-method')).toBe('post')
    })

    /*
     * Le renvoi du lien n'enregistre rien : sans réponse du serveur, il dit que
     * l'envoi n'est pas confirmé, et non le message général d'une écriture
     * (#2048).
     */
    it('dit, sans réponse du serveur, que l’envoi du lien n’est pas confirmé', () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm, { mustVerifyEmail: true })
        const renvoi = wrapper
            .findAllComponents({ name: 'Link' })
            .find((lien) => lien.props('href') === '/verification.send')
        const { rendu, annonces } = annoncesPendant(() => renvoi.props('onNetworkError')({ code: 'ERR_NETWORK' }))

        expect(rendu).toBe(false)
        expect(annonces).toEqual([ENVOI_DU_LIEN_NON_CONFIRME])
        expect(annonces).not.toContain(ECRITURE_NON_CONFIRMEE)
    })

    it('ne confirme le renvoi que pour le statut que Laravel envoie', () => {
        signedInAs(sam)

        const sent = mountPartial(UpdateProfileInformationForm, {
            mustVerifyEmail: true,
            status: 'verification-link-sent',
        })
        const other = mountPartial(UpdateProfileInformationForm, {
            mustVerifyEmail: true,
            status: 'profile-updated',
        })

        expect(sent.text()).toContain('Un nouveau lien a été envoyé.')
        expect(other.text()).not.toContain('Un nouveau lien a été envoyé.')
    })

    it('occupe le bouton tant que la requête est en vol, et le libère après', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)
        const button = () => wrapper.find('[data-testid="save-profile-button"]')

        expect(button().attributes('aria-busy')).toBe('false')

        await submit(wrapper)

        expect(button().attributes('aria-busy')).toBe('true')

        await settleRequest()

        expect(button().attributes('aria-busy')).toBe('false')
    })

    /** L'étiquette du champ qui n'apparaît que lorsque l'adresse change. */
    const currentPasswordLabel = 'Mot de passe actuel'

    const hasField = (wrapper, labelText) =>
        wrapper.findAll('label').some((label) => label.text().replace(/\s*\*$/, '') === labelText)

    it('ne demande le mot de passe actuel que lorsque l’adresse change', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm, { adresseVerifiee: true })

        expect(hasField(wrapper, currentPasswordLabel)).toBe(false)

        await typeInto(wrapper, 'Nom', 'Samuel')

        // Le serveur laisse passer le nom seul sans mot de passe : en demander un
        // quand même bloquerait les comptes qui n'en ont jamais eu.
        expect(hasField(wrapper, currentPasswordLabel)).toBe(false)

        await typeInto(wrapper, 'Email', 'nouveau@example.com')

        expect(hasField(wrapper, currentPasswordLabel)).toBe(true)
        expect(wrapper.find('[data-testid="profile-email-change-notice"]').text()).toContain(
            'Ton adresse actuelle sera alors prévenue du changement',
        )

        await typeInto(wrapper, currentPasswordLabel, 'secret')

        expect(wrapper.vm.form.current_password).toBe('secret')
        expect(wrapper.find('input[autocomplete="current-password"]').attributes('type')).toBe('password')
    })

    it('ne promet l’avis à l’adresse actuelle que si elle est vérifiée', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm, { adresseVerifiee: false })

        await typeInto(wrapper, 'Email', 'nouveau@example.com')

        // Le serveur ne prévient pas une adresse que personne n'a prouvée : le
        // formulaire ne l'annonce pas non plus. Il dit en revanche, dans les
        // deux cas, que l'adresse ne change qu'une fois le lien suivi.
        const notice = wrapper.find('[data-testid="profile-email-change-notice"]').text()

        expect(notice).not.toContain('sera alors prévenue')
        expect(notice).toContain('Un lien partira à la nouvelle adresse')
        expect(notice).toContain('qu’une fois ce lien suivi.')
    })

    it('oublie le mot de passe saisi quand l’adresse revient à celle du compte', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        await typeInto(wrapper, 'Email', 'nouveau@example.com')
        await typeInto(wrapper, currentPasswordLabel, 'secret')
        await typeInto(wrapper, 'Email', 'sam@example.com')

        expect(hasField(wrapper, currentPasswordLabel)).toBe(false)
        expect(wrapper.vm.form.current_password).toBe('')
    })

    it('sur un mot de passe refusé, vide le champ et y remet le curseur', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        await typeInto(wrapper, 'Email', 'nouveau@example.com')
        await typeInto(wrapper, currentPasswordLabel, 'mauvais')
        wrapper.vm.form.errors = { current_password: 'Ce mot de passe ne correspond pas à ton compte.' }

        await submit(wrapper)
        formPatch.mock.calls[0][1].onError()
        await nextTick()

        expect(wrapper.vm.form.current_password).toBe('')
        expect(wrapper.vm.form.email).toBe('nouveau@example.com')
        expect(focusedFieldLabel(wrapper)).toBe(`${currentPasswordLabel} *`)
    })

    it('sur un refus qui ne vise pas le mot de passe, garde ce qui a été saisi', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        await typeInto(wrapper, 'Email', 'nouveau@example.com')
        await typeInto(wrapper, currentPasswordLabel, 'bon-mot-de-passe')
        wrapper.vm.form.errors = { email: 'Cette adresse est invalide.' }

        await submit(wrapper)
        formPatch.mock.calls[0][1].onError()
        await nextTick()

        expect(wrapper.vm.form.current_password).toBe('bon-mot-de-passe')
        expect(wrapper.vm.form.email).toBe('nouveau@example.com')
    })

    it('referme le champ une fois la demande envoyée, l’adresse du compte n’ayant pas changé', async () => {
        currentPage = reactive({ props: { auth: { user: { ...sam } } } })

        const wrapper = mountPartial(UpdateProfileInformationForm)

        await typeInto(wrapper, 'Email', 'nouveau@example.com')
        await typeInto(wrapper, currentPasswordLabel, 'secret')
        await submit(wrapper)

        // Ce qu'Inertia rend après la redirection : le compte garde son adresse
        // tant que le lien envoyé à la nouvelle n'est pas suivi. Le champ y
        // revient, et le mot de passe, qui ne servait qu'à elle, s'efface.
        formPatch.mock.calls[0][1].onSuccess()
        await nextTick()

        expect(wrapper.vm.form.email).toBe('sam@example.com')
        expect(hasField(wrapper, currentPasswordLabel)).toBe(false)
        expect(wrapper.vm.form.current_password).toBe('')
    })

    it('dit ce que devient la demande, avec la même phrase que la nouvelle adresse soit libre ou prise', () => {
        signedInAs(sam)

        const statut = (status) =>
            mountPartial(UpdateProfileInformationForm, { status }).find('[data-testid="profile-email-status"]')

        expect(statut('lien-de-changement-d-adresse-envoye').text()).toBe(
            'Un courriel part vers la nouvelle adresse. Ton adresse ne changera qu’une fois le lien qu’il contient suivi, depuis un appareil où tu es connecté.',
        )
        expect(statut('lien-de-changement-d-adresse-envoye').attributes('role')).toBe('status')
        expect(statut('adresse-confirmee').text()).toBe('Ta nouvelle adresse est enregistrée et vérifiée.')
        expect(statut('lien-de-changement-d-adresse-perime').text()).toContain('Ce lien ne vaut plus')
        expect(statut('adresse-deja-prise').text()).toContain('la tienne n’a pas changé')
        expect(statut('verification-link-sent').exists()).toBe(false)
        expect(statut(undefined).exists()).toBe(false)
    })

    it('dit à une adresse que la messagerie n’écrit pas qu’aucun lien ne lui parvient, et d’en changer', () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm, {
            mustVerifyEmail: true,
            status: 'adresse-que-la-messagerie-n-ecrit-pas',
        })
        const avis = wrapper.find('[data-testid="profile-email-status"]')

        expect(avis.attributes('role')).toBe('status')
        expect(avis.text()).toBe(
            'Notre messagerie ne sait pas écrire à ton adresse actuelle : aucun lien ne peut lui parvenir. Change-la ci-dessus, le lien partira à la nouvelle.',
        )
        expect(wrapper.text()).not.toContain('Un nouveau lien a été envoyé.')
    })

    /*
     * Un compte ancien peut porter une adresse que la spécification HTML d'un
     * champ `type="email"` refuse (commentaire, tiret bas dans le domaine,
     * point final) : le navigateur n'envoyait pas le formulaire, nom compris,
     * que le serveur accepte (#2075). `requestSubmit()` juge le formulaire
     * comme un clic sur « Enregistrer ».
     */
    it('enregistre le nom d’un compte dont le navigateur refuserait l’adresse actuelle', async () => {
        signedInAs({ name: 'Avant', email: 'camille(salle)@example.org' })

        const wrapper = mountPartial(UpdateProfileInformationForm)
        const champDeLAdresse = wrapper.find('input[type="email"]').element

        expect(champDeLAdresse.validity.typeMismatch).toBe(true)

        await typeInto(wrapper, 'Nom', 'Après')
        wrapper.find('form').element.requestSubmit()
        await nextTick()

        expect(formPatch).toHaveBeenCalledTimes(1)
        expect(formPatch.mock.calls[0][0]).toBe('/profile.update')
        expect(wrapper.vm.form.name).toBe('Après')
        expect(wrapper.vm.form.email).toBe('camille(salle)@example.org')
    })

    it('propose de renvoyer le lien quand l’adresse n’est plus vérifiée', async () => {
        currentPage = reactive({ props: { auth: { user: { ...sam } } } })

        const wrapper = mountPartial(UpdateProfileInformationForm, { mustVerifyEmail: true, adresseVerifiee: true })
        const unverifiedBanner = () => wrapper.find('[data-testid="profile-email-unverified"]')

        expect(unverifiedBanner().exists()).toBe(false)

        // Ce que la page reçoit quand le panneau a changé l'adresse : une
        // adresse qui n'est pas vérifiée. Tant qu'elle ne l'est pas, un nouveau
        // changement ne prévient que la dernière adresse vérifiée : le renvoi
        // doit se voir. (Depuis le profil, le lien suivi vérifie l'adresse.)
        currentPage.props.auth.user = { ...sam, email: 'nouveau@example.com' }
        await wrapper.setProps({ adresseVerifiee: false })

        expect(unverifiedBanner().text()).toContain(warning)
        expect(unverifiedBanner().find('a[href="/verification.send"]').attributes('data-method')).toBe('post')
    })

    it('dit à un compte relié à un fournisseur comment obtenir un mot de passe', async () => {
        signedInAs(sam)

        const social = mountPartial(UpdateProfileInformationForm, { fournisseurDeConnexion: 'Google' })
        const passwordOnly = mountPartial(UpdateProfileInformationForm)
        const help = (wrapper) => wrapper.find('[data-testid="profile-social-password-help"]')

        expect(help(social).exists()).toBe(false)

        await typeInto(social, 'Email', 'nouveau@example.com')
        await typeInto(passwordOnly, 'Email', 'nouveau@example.com')

        expect(help(social).text()).toContain('Ton compte est relié à Google.')
        expect(help(social).text()).toContain('« Mot de passe oublié ? »')
        expect(help(social).text()).toContain('Le lien part à ton adresse actuelle, sam@example.com.')
        expect(help(passwordOnly).exists()).toBe(false)

        // Une fois que le serveur a répondu, son message dit la même chose sous
        // le champ : l'encadré s'efface plutôt que de le répéter.
        social.vm.form.errors = { current_password: 'Ton compte est relié à Google. …' }
        await nextTick()

        expect(help(social).exists()).toBe(false)
    })

    /*
     * Le lien « mot de passe oublié » ne part pas à une adresse que la
     * messagerie n'écrit pas telle quelle, qu'un compte d'avant #2075 peut
     * porter : l'encadré ne le promet pas, et renvoie à un administrateur.
     */
    it('ne promet aucun lien à un compte relié à un fournisseur dont la messagerie n’écrit pas l’adresse', async () => {
        signedInAs({ name: 'Camille', email: 'camille(salle)@example.org' })

        const wrapper = mountPartial(UpdateProfileInformationForm, {
            fournisseurDeConnexion: 'Google',
            peutRecevoirLeLienDeReinitialisation: false,
        })

        await typeInto(wrapper, 'Email', 'nouveau@example.com')
        const aide = wrapper.find('[data-testid="profile-social-password-help"]').text()

        expect(aide).toBe(
            'Ton compte est relié à Google. Si tu n’as jamais choisi de mot de passe, aucun lien ne peut t’en donner un : nous n’en envoyons pas à ton adresse actuelle, camille(salle)@example.org. Demande à un administrateur de l’application de la changer.',
        )
        expect(aide).not.toContain('Mot de passe oublié')
    })

    it('annonce « Enregistré » dans une région role="status" déjà présente avant le message (#2355)', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
        expect(wrapper.get('[role="status"]').text()).toBe('')

        wrapper.vm.form.recentlySuccessful = true
        await nextTick()

        expect(wrapper.get('[role="status"]').text()).toBe('Enregistré')
    })

    it('ne confirme l’enregistrement qu’une fois qu’il a eu lieu', async () => {
        signedInAs(sam)

        const wrapper = mountPartial(UpdateProfileInformationForm)

        expect(wrapper.text()).not.toContain('Enregistré')

        wrapper.vm.form.recentlySuccessful = true
        await nextTick()

        expect(wrapper.text()).toContain('Enregistré')
    })

    /*
     * Le champ d'adresse porte la nouvelle adresse, qui ne devient
     * l'identifiant du compte qu'une fois le lien suivi. Déclarée `username`,
     * elle faisait du formulaire une connexion pour un gestionnaire de mots de
     * passe, qui proposait de ranger le mot de passe actuel, demandé à côté,
     * sous elle (#2076). Le champ se déclare `email`, et le formulaire porte
     * l'identifiant du compte, caché et jamais envoyé, comme celui du mot de
     * passe.
     */
    describe('identifiant du compte pour les gestionnaires de mots de passe', () => {
        const identifiant = (wrapper) => wrapper.find('input[autocomplete="username"]')

        it('déclare la nouvelle adresse `email`, et porte à part l’identifiant actuel du compte', async () => {
            signedInAs(sam)
            const wrapper = mountPartial(UpdateProfileInformationForm)

            await typeInto(wrapper, 'Email', 'nouveau@example.com')
            const champs = wrapper.findAll('form input').map((champ) => champ.attributes('autocomplete'))

            expect(wrapper.find('input[type="email"]').attributes('autocomplete')).toBe('email')
            expect(champs).toEqual(['name', 'email', 'username', 'current-password'])
            expect(identifiant(wrapper).element.value).toBe('sam@example.com')
            expect(identifiant(wrapper).attributes('type')).toBe('text')
        })

        it('se cache à tous : hors de l’écran, de la tabulation et de l’arbre d’accessibilité, sans libellé à lire', async () => {
            signedInAs(sam)
            const wrapper = mountPartial(UpdateProfileInformationForm)

            await typeInto(wrapper, 'Email', 'nouveau@example.com')
            const libelles = wrapper.findAll('label').map((libelle) => libelle.text().replace(/\s*\*$/, ''))

            expect(identifiant(wrapper).element.hidden).toBe(true)
            expect(identifiant(wrapper).attributes('aria-hidden')).toBe('true')
            expect(libelles).toEqual(['Nom', 'Email', currentPasswordLabel])
        })

        it('ne part pas avec le formulaire : ni nom, ni place dans les données envoyées', async () => {
            signedInAs(sam)
            const wrapper = mountPartial(UpdateProfileInformationForm)

            await typeInto(wrapper, 'Email', 'nouveau@example.com')
            await typeInto(wrapper, currentPasswordLabel, 'secret')
            await submit(wrapper)

            expect(identifiant(wrapper).element.value).toBe('sam@example.com')
            expect(identifiant(wrapper).attributes('name')).toBeUndefined()
            expect([...new FormData(wrapper.find('form').element).values()]).not.toContain('sam@example.com')
            expect(openRequest.email).toBe('nouveau@example.com')
            expect(Object.values(openRequest)).not.toContain('sam@example.com')
        })
    })
})

describe('Profile/Edit', () => {
    it('transmet l’état de vérification de l’adresse au formulaire d’adresse', () => {
        const mountEdit = (adresseVerifiee) =>
            mount(ProfileEdit, {
                props: { mustVerifyEmail: true, adresseVerifiee },
                shallow: true,
                global: {
                    mocks: { route: globalThis.route },
                    stubs: { AuthenticatedLayout: layoutStub, GlassCard: passesSlot },
                },
            })
        const formProp = (wrapper) => wrapper.findComponent(UpdateProfileInformationForm).props('adresseVerifiee')

        // `auth.user` ne le dit pas : sans cette prop, le formulaire ne savait ni
        // annoncer l'avis à l'adresse actuelle, ni proposer le renvoi du lien.
        expect(formProp(mountEdit(true))).toBe(true)
        expect(formProp(mountEdit(false))).toBe(false)
    })

    it('transmet le fournisseur de connexion au formulaire d’adresse', () => {
        const wrapper = mount(ProfileEdit, {
            props: { mustVerifyEmail: true, fournisseurDeConnexion: 'GitHub' },
            shallow: true,
            global: {
                mocks: { route: globalThis.route },
                stubs: { AuthenticatedLayout: layoutStub, GlassCard: passesSlot },
            },
        })

        // Sans lui, le formulaire ne saurait pas qu'il parle à un compte qui peut
        // n'avoir aucun mot de passe, et le refus du serveur resterait la seule
        // explication.
        expect(wrapper.findComponent(UpdateProfileInformationForm).props('fournisseurDeConnexion')).toBe('GitHub')
    })

    it('dit au formulaire d’adresse si le lien « mot de passe oublié » parvient à l’adresse actuelle', () => {
        const mountEdit = (props) =>
            mount(ProfileEdit, {
                props: { mustVerifyEmail: true, fournisseurDeConnexion: 'GitHub', ...props },
                shallow: true,
                global: {
                    mocks: { route: globalThis.route },
                    stubs: { AuthenticatedLayout: layoutStub, GlassCard: passesSlot },
                },
            })
        const formProp = (wrapper) =>
            wrapper.findComponent(UpdateProfileInformationForm).props('peutRecevoirLeLienDeReinitialisation')

        // Sans elle, le formulaire promettait le lien « mot de passe oublié »
        // à une adresse qui ne le reçoit pas.
        expect(formProp(mountEdit({ peutRecevoirLeLienDeReinitialisation: false }))).toBe(false)
        expect(formProp(mountEdit({ peutRecevoirLeLienDeReinitialisation: true }))).toBe(true)
        expect(formProp(mountEdit({}))).toBe(true)
    })

    /*
     * Le changement du mot de passe et la suppression du compte demandent eux
     * aussi le mot de passe actuel : sans ces props, ils ne pouvaient pas dire
     * à un compte relié à un fournisseur comment en obtenir un (#2104).
     */
    it('transmet le fournisseur, et si le lien lui parvient, aux formulaires du mot de passe et de la suppression', () => {
        const mountEdit = (props) =>
            mount(ProfileEdit, {
                props: { mustVerifyEmail: true, ...props },
                shallow: true,
                global: {
                    mocks: { route: globalThis.route },
                    stubs: { AuthenticatedLayout: layoutStub, GlassCard: passesSlot },
                },
            })
        const propsDe = (wrapper, formulaire) => {
            const { fournisseurDeConnexion, peutRecevoirLeLienDeReinitialisation } = wrapper
                .findComponent(formulaire)
                .props()

            return { fournisseurDeConnexion, peutRecevoirLeLienDeReinitialisation }
        }

        const relie = mountEdit({ fournisseurDeConnexion: 'Google', peutRecevoirLeLienDeReinitialisation: false })
        const seul = mountEdit({})

        for (const formulaire of [UpdatePasswordForm, DeleteUserForm]) {
            expect(propsDe(relie, formulaire)).toEqual({
                fournisseurDeConnexion: 'Google',
                peutRecevoirLeLienDeReinitialisation: false,
            })
            expect(propsDe(seul, formulaire)).toEqual({
                fournisseurDeConnexion: null,
                peutRecevoirLeLienDeReinitialisation: true,
            })
        }
    })
})
