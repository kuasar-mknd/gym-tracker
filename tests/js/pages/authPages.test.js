import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const formPost = vi.fn()
const haptic = vi.fn()

/**
 * The six guest pages are thin, and every one of them is thin in the same way:
 * a `useForm`, a submit handler, and a handful of `v-if`s. What they are not is
 * inert — each one decides which fields survive a failed attempt, and getting
 * that wrong is the difference between retyping a password and retyping the
 * whole form (or, on the reset page, between a working link and a dead one).
 *
 * So the `useForm` stand-in is reactive and behaves like Inertia's: `post`
 * raises `processing` and leaves it raised until the test settles the request,
 * and `reset` restores the initial values of the fields it is given — all of
 * them when given none. An inert bag of values would let a page that resets
 * nothing, or resets everything, pass identically.
 */
let openRequest = null

vi.mock('@inertiajs/vue3', async () => {
    const { reactive } = await vi.importActual('vue')

    return {
        Head: { template: '<div />' },
        Link: {
            props: { href: { type: String, default: '' }, method: { type: String, default: 'get' } },
            template: '<a :href="href" :data-method="method"><slot /></a>',
        },
        useForm: (data) => {
            const initial = structuredClone(data)

            const form = reactive({
                ...data,
                errors: {},
                processing: false,
                recentlySuccessful: false,
                post: (...args) => {
                    form.processing = true
                    openRequest = form

                    return formPost(...args)
                },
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

vi.mock('@/composables/useHaptics', () => ({ triggerHaptic: (...args) => haptic(...args) }))

/** La déconnexion se teste dans useDeconnexion.test.js ; ici, seulement l'appel. */
const seDeconnecter = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useDeconnexion', () => ({ seDeconnecter }))

import ConfirmPassword from '@/Pages/Auth/ConfirmPassword.vue'
import ForgotPassword from '@/Pages/Auth/ForgotPassword.vue'
import Login from '@/Pages/Auth/Login.vue'
import Register from '@/Pages/Auth/Register.vue'
import ResetPassword from '@/Pages/Auth/ResetPassword.vue'
import VerifyEmail from '@/Pages/Auth/VerifyEmail.vue'
import LogoApple from '@/Components/Marques/LogoApple.vue'
import LogoGitHub from '@/Components/Marques/LogoGitHub.vue'
import LogoGoogle from '@/Components/Marques/LogoGoogle.vue'
import { passesSlot } from './pageStubs'

/** GuestLayout fills a card and a footer; a default-only stub drops the footer. */
const guestLayoutStub = { template: '<div><slot /><slot name="footer" /></div>' }

beforeAll(() => {
    globalThis.route = (name, params) => (params === undefined ? `/${name}` : `/${name}/${params}`)
})

beforeEach(() => {
    vi.clearAllMocks()
    openRequest = null
})

/** Les pages montées dans le document, démontées après chaque test. */
const pagesDansLeDocument = []

/*
 * `dansLeDocument` attache la page au document : depuis jsdom 31.1, comme le
 * navigateur, `requestSubmit()` n'envoie pas un formulaire détaché.
 */
const mountPage = (component, { props = {}, page = {}, dansLeDocument = false } = {}) => {
    const wrapper = mount(component, {
        props,
        ...(dansLeDocument ? { attachTo: document.body } : {}),
        global: {
            directives: { press: {} },
            mocks: { route: globalThis.route, $page: { props: page } },
            stubs: { GuestLayout: guestLayoutStub, GlassCard: passesSlot },
        },
    })

    if (dansLeDocument) {
        pagesDansLeDocument.push(wrapper)
    }

    return wrapper
}

afterEach(() => {
    pagesDansLeDocument.splice(0).forEach((wrapper) => wrapper.unmount())
})

/** The options object the page handed to `form.post`, callbacks included. */
const submitted = () => formPost.mock.calls[0]

const submit = async (wrapper) => {
    await wrapper.find('form').trigger('submit')
}

/** Ends the request Inertia would have had in flight. */
const settleRequest = async () => {
    openRequest.processing = false
    await nextTick()
}

const inputNamed = (wrapper, name) => wrapper.find(`input[name="${name}"]`)

/**
 * Types into the box sitting under a given label, going through the label's
 * `for` so the field is identified the way a user identifies it — by what it is
 * called on screen, not by its position in the form.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 * @param {string} labelText - The visible label.
 * @param {string} value - What to type.
 * @returns {Promise<void>}
 */
const typeInto = async (wrapper, labelText, value) => {
    await champSousLeLibelle(wrapper, labelText).setValue(value)
}

/**
 * Le champ que nomme un libellé visible, trouvé par le `for` du libellé.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 * @param {string} libelle - Le libellé, sans l'astérisque d'un champ requis.
 * @returns {import('@vue/test-utils').DOMWrapper<Element>}
 */
const champSousLeLibelle = (wrapper, libelle) => {
    // A required field's label carries a trailing asterisk for sighted users.
    const label = wrapper.findAll('label').find((candidate) => candidate.text().replace(/\s*\*$/, '') === libelle)

    return wrapper.find(`#${label.attributes('for')}`)
}

/**
 * Le refus que le champ annonce, lu par son `aria-describedby` : la phrase
 * qu'un lecteur d'écran lit avec le champ, sans l'icône qui la précède, ou
 * null s'il n'en annonce aucun.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 * @param {import('@vue/test-utils').DOMWrapper<Element>} champ
 * @returns {string|null}
 */
const refusAnnonceSous = (wrapper, champ) => {
    const refus = champ.attributes('aria-describedby')

    return refus === undefined ? null : wrapper.find(`#${refus} p`).text()
}

/**
 * The social providers a page actually offers, in the order it offers them,
 * read from the name each button carries (« Continuer avec Google »).
 */
const providersOffered = (wrapper) =>
    wrapper.findAll('a[href^="/social.redirect/"]').map((lien) => lien.attributes('aria-label').split(' avec ').at(-1))

/** Les attributs par lesquels un élément fait télécharger une adresse au navigateur. */
const ATTRIBUTS_QUI_CHARGENT = ['src', 'srcset', 'poster', 'data', 'href', 'xlink:href']

/** Une adresse absolue (`https://…`) ou sans protocole (`//hote/…`) : une autre origine. */
const VIENT_D_AILLEURS = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i

/**
 * Ce qu'une page montée ferait charger au navigateur depuis une autre origine
 * (#2051) : un attribut qui télécharge (`src`, `srcset`, `href` d'un `<link>`
 * ou d'un `<use>`…) ou un `url()` dans n'importe quel attribut, style compris.
 * Le `href` d'un lien `<a>` n'en fait pas partie : seul un clic le suit.
 *
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 * @returns {string[]} Chaque adresse, avec l'élément et l'attribut qui la portent.
 */
const ressourcesDAutresOrigines = (wrapper) =>
    [wrapper.element, ...wrapper.element.querySelectorAll('*')].flatMap((element) =>
        [...element.attributes].flatMap(({ name, value }) => {
            const charge = ATTRIBUTS_QUI_CHARGENT.includes(name) && !(name === 'href' && element.localName === 'a')
            const adresses = [
                ...(charge ? (name === 'srcset' ? value.split(',') : [value]) : []),
                ...[...value.matchAll(/url\(\s*['"]?([^'")\s]+)/g)].map(([, adresse]) => adresse),
            ]

            return adresses
                .map((adresse) => adresse.trim().split(/\s+/)[0])
                .filter((adresse) => VIENT_D_AILLEURS.test(adresse))
                .map((adresse) => `<${element.localName} ${name}="${adresse}">`)
        }),
    )

describe('Login', () => {
    it('se titre par son contexte, en casse de phrase, sans emoji ni point d’exclamation', () => {
        const titre = mountPage(Login).get('h2')

        expect(titre.text()).toBe('Connexion')
        expect(titre.classes()).toContain('titre-ecran')
    })

    it('poste vers la route de connexion', async () => {
        const wrapper = mountPage(Login)

        await submit(wrapper)

        expect(submitted()[0]).toBe('/login')
    })

    it('garde l’email et n’efface que le mot de passe quand la requête retombe', async () => {
        const wrapper = mountPage(Login)
        wrapper.vm.form.email = 'sam@example.com'
        wrapper.vm.form.password = 'hunter2'

        await submit(wrapper)
        submitted()[1].onFinish()
        await nextTick()

        // Resetting the whole form here makes a mistyped password cost the email
        // too, on every single retry.
        expect(wrapper.vm.form.email).toBe('sam@example.com')
        expect(wrapper.vm.form.password).toBe('')
        expect(inputNamed(wrapper, 'email').element.value).toBe('sam@example.com')
    })

    it('range ce qui est tapé dans le champ qui porte l’étiquette', async () => {
        const wrapper = mountPage(Login)

        await typeInto(wrapper, 'Email', 'sam@example.com')
        await typeInto(wrapper, 'Mot de passe', 'hunter2')

        // Label to field, one pair at a time: two boxes bound to the same value,
        // or bound to each other's, still leave a form that looks filled in.
        expect(wrapper.vm.form.email).toBe('sam@example.com')
        expect(wrapper.vm.form.password).toBe('hunter2')
    })

    it('retient la session quand on coche « Se souvenir », et la lâche quand on la décoche', async () => {
        const wrapper = mountPage(Login)
        const case_ = wrapper.get('input[type="checkbox"]')

        expect(wrapper.vm.form.remember).toBe(false)

        await case_.setValue(true)
        expect(wrapper.vm.form.remember).toBe(true)

        await case_.setValue(false)
        expect(wrapper.vm.form.remember).toBe(false)
    })

    it('vibre différemment selon que la connexion passe ou échoue', async () => {
        const wrapper = mountPage(Login)

        await submit(wrapper)
        submitted()[1].onSuccess()
        submitted()[1].onError()

        expect(haptic.mock.calls).toEqual([['success'], ['error']])
    })

    it('occupe le bouton tant que la requête est en vol, et le libère après', async () => {
        const wrapper = mountPage(Login)
        const button = () => wrapper.find('[data-testid="login-button"]')

        expect(button().attributes('aria-busy')).toBe('false')

        await submit(wrapper)

        // Asserted while the request is still open: a button never bound to
        // `processing` reads as idle here and idle again at the end, which an
        // after-the-fact check cannot tell apart from a working one.
        expect(button().attributes('aria-busy')).toBe('true')
        expect(button().attributes('disabled')).toBeDefined()

        await settleRequest()

        expect(button().attributes('aria-busy')).toBe('false')
        expect(button().attributes('disabled')).toBeUndefined()
    })

    it('n’offre le lien d’oubli que si le serveur dit que la route existe', () => {
        const withLink = mountPage(Login, { props: { canResetPassword: true } })
        const without = mountPage(Login, { props: { canResetPassword: false } })

        expect(withLink.text()).toContain('Mot de passe oublié ?')
        expect(without.text()).not.toContain('Mot de passe oublié ?')
    })

    it('affiche le message de statut du serveur, et rien quand il n’y en a pas', () => {
        expect(mountPage(Login, { props: { status: 'Lien envoyé.' } }).text()).toContain('Lien envoyé.')
        expect(mountPage(Login).text()).not.toContain('Lien envoyé.')
    })

    it('n’offre aucun fournisseur tant que le serveur ne l’a pas dit', () => {
        // Fail closed, not open. This used to default each provider to enabled,
        // and since the flag was never shared at all the default won every time
        // — which is how the Apple button stayed on the page while every click
        // on it answered 500. A button that cannot work is worse than a missing
        // one: it looks like a way in.
        const wrapper = mountPage(Login)

        expect(providersOffered(wrapper)).toEqual([])
    })

    it('offre les trois quand le serveur les déclare tous utilisables', () => {
        const wrapper = mountPage(Login, {
            page: { social_login_enabled: { google: true, github: true, apple: true } },
        })

        expect(providersOffered(wrapper)).toEqual(['Google', 'GitHub', 'Apple'])
    })

    it('ne retire que le fournisseur désactivé', () => {
        const wrapper = mountPage(Login, {
            page: { social_login_enabled: { google: false, github: true, apple: true } },
        })

        // Checked provider by provider rather than through the page text: a
        // single "Google is gone" assertion is just as happy when GitHub and
        // Apple have gone with it.
        expect(providersOffered(wrapper)).toEqual(['GitHub', 'Apple'])
    })

    it('retire chacun des trois quand il est le seul désactivé', () => {
        const github = mountPage(Login, {
            page: { social_login_enabled: { google: true, github: false, apple: true } },
        })
        const apple = mountPage(Login, {
            page: { social_login_enabled: { google: true, github: true, apple: false } },
        })

        expect(providersOffered(github)).toEqual(['Google', 'Apple'])
        expect(providersOffered(apple)).toEqual(['Google', 'GitHub'])
    })

    it('envoie chaque bouton social vers son propre fournisseur', () => {
        const wrapper = mountPage(Login, {
            page: { social_login_enabled: { google: true, github: true, apple: true } },
        })

        // Paired label by label: the three links all pointing at Google would
        // satisfy any assertion made on the set of hrefs alone.
        expect(
            wrapper
                .findAll('a[aria-label^="Continuer avec"]')
                .map((link) => [link.attributes('aria-label'), link.attributes('href')]),
        ).toEqual([
            ['Continuer avec Google', '/social.redirect/google'],
            ['Continuer avec GitHub', '/social.redirect/github'],
            ['Continuer avec Apple', '/social.redirect/apple'],
        ])
    })

    it('ne propose le raccourci de développement que sur une instance locale', () => {
        expect(
            mountPage(Login, { page: { is_local: true } })
                .find('a[href="/__dev-login"]')
                .exists(),
        ).toBe(true)
        expect(mountPage(Login).find('a[href="/__dev-login"]').exists()).toBe(false)
    })
})

describe('Register', () => {
    it('se titre par son contexte, en casse de phrase, sans emoji ni point d’exclamation', () => {
        const titre = mountPage(Register).get('h2')

        expect(titre.text()).toBe('Inscription')
        expect(titre.classes()).toContain('titre-ecran')
    })

    it('poste vers la route d’inscription', async () => {
        const wrapper = mountPage(Register)

        await submit(wrapper)

        expect(submitted()[0]).toBe('/register')
    })

    it('garde le nom et l’email, et n’efface que les deux mots de passe', async () => {
        const wrapper = mountPage(Register)
        Object.assign(wrapper.vm.form, {
            name: 'Sam',
            email: 'sam@example.com',
            password: 'hunter2',
            password_confirmation: 'hunter3',
        })

        await submit(wrapper)
        submitted()[1].onFinish()
        await nextTick()

        expect([wrapper.vm.form.name, wrapper.vm.form.email]).toEqual(['Sam', 'sam@example.com'])
        expect([wrapper.vm.form.password, wrapper.vm.form.password_confirmation]).toEqual(['', ''])
    })

    it('range chacun des quatre champs sous sa propre étiquette', async () => {
        const wrapper = mountPage(Register)

        await typeInto(wrapper, 'Nom', 'Sam')
        await typeInto(wrapper, 'Email', 'sam@example.com')
        await typeInto(wrapper, 'Mot de passe', 'hunter2')
        await typeInto(wrapper, 'Confirmer le mot de passe', 'hunter2-bis')

        // The two password boxes are the ones worth pairing: bound to the same
        // field they always agree, and the confirmation stops checking anything.
        expect(wrapper.vm.form).toMatchObject({
            name: 'Sam',
            email: 'sam@example.com',
            password: 'hunter2',
            password_confirmation: 'hunter2-bis',
        })
    })

    it('vibre différemment selon que l’inscription passe ou échoue', async () => {
        const wrapper = mountPage(Register)

        await submit(wrapper)
        submitted()[1].onSuccess()
        submitted()[1].onError()

        expect(haptic.mock.calls).toEqual([['success'], ['error']])
    })

    it('occupe le bouton tant que la requête est en vol', async () => {
        const wrapper = mountPage(Register)
        const button = () => wrapper.find('[data-testid="register-button"]')

        await submit(wrapper)

        expect(button().attributes('aria-busy')).toBe('true')

        await settleRequest()

        expect(button().attributes('aria-busy')).toBe('false')
    })

    it('annonce avant l’envoi que le compte s’ouvre par le lien envoyé à l’adresse', () => {
        // Le serveur ne connecte plus personne à l'inscription : sans cette
        // phrase, la page de connexion qui suit surprendrait.
        expect(mountPage(Register).find('[data-testid="register-link-notice"]').text()).toBe(
            'Un lien partira à ton adresse : ton compte s’ouvre une fois ce lien suivi.',
        )
    })
})

/*
 * Les logos des fournisseurs venaient d'un site d'icônes tiers : chaque visite
 * lui donnait l'adresse IP, le navigateur et la page de la personne, et la CSP
 * devait lui ouvrir `img-src` (#2051). Ils sont désormais dessinés par
 * l'application, dans le bouton même, et chaque bouton porte un nom.
 */
describe.each([
    ['Login', Login, 'Continuer avec'],
    ['Register', Register, "S'inscrire avec"],
])('%s : les boutons des fournisseurs', (_page, page, verbe) => {
    const tousDeclares = { page: { social_login_enabled: { google: true, github: true, apple: true } } }

    /**
     * Logo par logo : trois boutons qui dessineraient tous le « G » de Google
     * porteraient encore chacun un logo.
     */
    it('dessine dans chaque bouton le logo de son fournisseur, sans image à télécharger', () => {
        const liens = mountPage(page, tousDeclares).findAll('a[href^="/social.redirect/"]')

        expect(
            liens.map((lien) => [
                lien.attributes('href'),
                lien.findComponent(LogoGoogle).exists(),
                lien.findComponent(LogoGitHub).exists(),
                lien.findComponent(LogoApple).exists(),
                lien.find('img').exists(),
            ]),
        ).toEqual([
            ['/social.redirect/google', true, false, false, false],
            ['/social.redirect/github', false, true, false, false],
            ['/social.redirect/apple', false, false, true, false],
        ])
    })

    it('nomme chaque bouton par son action, le logo restant muet', () => {
        const liens = mountPage(page, tousDeclares).findAll('a[href^="/social.redirect/"]')

        expect(
            liens.map((lien) => [lien.attributes('aria-label'), lien.find('svg').attributes('aria-hidden')]),
        ).toEqual([
            [`${verbe} Google`, 'true'],
            [`${verbe} GitHub`, 'true'],
            [`${verbe} Apple`, 'true'],
        ])
    })

    /**
     * Les règles d'Apple : le logo remplit tout le bouton, sans marge ajoutée
     * ni fichier rogné sur la sienne, et c'est un masque qui lui donne la forme
     * des boutons voisins. Ce masque est le bouton lui-même.
     */
    it('rogne le carré d’Apple à la forme de ses voisins, sans marge autour du logo', () => {
        const liens = mountPage(page, tousDeclares).findAll('a[href^="/social.redirect/"]')
        const arrondi = (lien) => lien.classes().filter((classe) => classe.startsWith('rounded'))
        const apple = liens.at(-1)
        const taille = (element) => element.classes().filter((classe) => /^[hw]-/.test(classe))

        expect(liens.map(arrondi)).toEqual([['rounded-xl'], ['rounded-xl'], ['rounded-xl']])
        expect(apple.classes()).toContain('overflow-hidden')
        expect(taille(apple.find('svg'))).toEqual(taille(apple))
        expect(apple.find('svg').attributes('viewBox')).toBe('6 6 44 44')
    })

    it('ne fait rien charger d’une autre origine', () => {
        expect(ressourcesDAutresOrigines(mountPage(page, tousDeclares))).toEqual([])
    })

    it('ne montre la séparation « Ou … » que s’il reste un fournisseur à proposer', () => {
        const aucun = mountPage(page, {
            page: { social_login_enabled: { google: false, github: false, apple: false } },
        })
        const un = mountPage(page, { page: { social_login_enabled: { google: false, github: false, apple: true } } })
        const separation = `Ou ${verbe.charAt(0).toLowerCase()}${verbe.slice(1)}`

        expect(aucun.text()).not.toContain(separation)
        expect(un.text()).toContain(separation)
    })
})

it('sait encore voir une ressource d’une autre origine dans une page montée', () => {
    const echantillon = mount({
        template: `
            <div>
                <a href="https://example.org/aide">Aide</a>
                <img src="https://icones.example.org/logo.svg" alt="" />
                <img srcset="/build/petit.png 1x, //cdn.example.org/grand.png 2x" alt="" />
                <div style="background-image: url('https://cdn.example.org/motif.png')"></div>
                <img src="data:image/png;base64,AAAA" alt="" />
                <svg><use href="https://icones.example.org/sprite.svg#g" /></svg>
            </div>
        `,
    })

    expect(ressourcesDAutresOrigines(echantillon)).toEqual([
        '<img src="https://icones.example.org/logo.svg">',
        '<img srcset="//cdn.example.org/grand.png">',
        '<div style="https://cdn.example.org/motif.png">',
        '<use href="https://icones.example.org/sprite.svg#g">',
    ])
})

/**
 * Des adresses que la messagerie écrit et que la règle `email` du serveur
 * admet, et que le navigateur refuse dans un champ `type="email"`, jugé selon
 * la spécification HTML : une partie locale entre guillemets, un domaine
 * littéral. Le lien « mot de passe oublié » leur part et les réinitialise
 * (`AdresseQueLaMessagerieSaitEcrireTest`), et le profil le leur promet
 * (#2104) : la demande et la réinitialisation portent `novalidate`, et
 * laissent le serveur en juger.
 */
const ADRESSES_QUE_SEUL_LE_NAVIGATEUR_REFUSE = ['"camille.martin"@example.org', 'camille@[192.0.2.1]']

/**
 * Ce que Chromium envoie d'un domaine internationalisé tapé dans un champ
 * `type="email"` (« camille.martin@bücher.example.org ») : sa forme Punycode,
 * sous laquelle l'inscription enregistre le compte depuis #2001, et sous
 * laquelle la demande le retrouve (mesuré sous Chromium 141). jsdom ne
 * convertit rien : le type du champ en tient lieu de preuve, et la page
 * envoie telle quelle la valeur que le champ lui donne.
 */
const DOMAINE_INTERNATIONALISE_EN_PUNYCODE = 'camille.martin@xn--bcher-kva.example.org'

/**
 * Le champ d'adresse des deux pages : `type="email"`, comme l'inscription et
 * la connexion (#2104). Un champ texte envoyait en Unicode le domaine
 * internationalisé tapé, sous lequel la demande ne retrouve pas un compte
 * enregistré en Punycode : la page disait le lien parti, et rien ne partait.
 * Les attributs du champ texte (`inputmode`, `autocapitalize`, `spellcheck`)
 * n'ont plus d'objet.
 */
const CHAMP_D_ADRESSE = { type: 'email' }

/** Les attributs qui faisaient d'un champ texte un champ d'adresse. */
const ATTRIBUTS_DU_CHAMP_TEXTE = ['inputmode', 'autocapitalize', 'spellcheck']

describe('ForgotPassword', () => {
    /** Le champ de l'adresse, trouvé par son libellé. */
    const champDeLAdresse = (wrapper) => champSousLeLibelle(wrapper, 'Email')

    it('tape l’adresse dans un champ type="email", sous un formulaire qui laisse le serveur en juger', () => {
        const wrapper = mountPage(ForgotPassword)
        const champ = champDeLAdresse(wrapper)

        expect(champ.attributes()).toMatchObject({ ...CHAMP_D_ADRESSE, autocomplete: 'email' })
        expect(ATTRIBUTS_DU_CHAMP_TEXTE.filter((attribut) => champ.attributes(attribut) !== undefined)).toEqual([])
        expect(champ.attributes('required')).toBeDefined()
        expect(wrapper.find('form').attributes('novalidate')).toBeDefined()
    })

    /*
     * `requestSubmit()` juge le formulaire comme un clic sur « Envoyer le
     * lien » : sans `novalidate`, jsdom refuse d'envoyer un champ
     * `type="email"` qu'il juge mal formé, comme le navigateur.
     */
    it.each(ADRESSES_QUE_SEUL_LE_NAVIGATEUR_REFUSE)(
        'envoie la demande pour %s, que le navigateur refuserait et que le serveur admet',
        async (adresse) => {
            const wrapper = mountPage(ForgotPassword, { dansLeDocument: true })

            await typeInto(wrapper, 'Email', adresse)

            expect(champDeLAdresse(wrapper).element.validity.typeMismatch).toBe(true)

            wrapper.find('form').element.requestSubmit()
            await nextTick()

            expect(formPost).toHaveBeenCalledTimes(1)
            expect(submitted()[0]).toBe('/password.email')
            expect(openRequest.email).toBe(adresse)
        },
    )

    it('envoie telle quelle la forme Punycode que Chromium donne d’un domaine internationalisé', async () => {
        const wrapper = mountPage(ForgotPassword, { dansLeDocument: true })

        await typeInto(wrapper, 'Email', DOMAINE_INTERNATIONALISE_EN_PUNYCODE)

        expect(champDeLAdresse(wrapper).element.validity.valid).toBe(true)

        wrapper.find('form').element.requestSubmit()
        await nextTick()

        expect(formPost).toHaveBeenCalledTimes(1)
        expect(openRequest.email).toBe(DOMAINE_INTERNATIONALISE_EN_PUNYCODE)
    })

    /*
     * `novalidate` : le navigateur n'arrête pas un champ vide, qu'il dirait
     * dans sa langue et hors de la page ; le serveur le refuse, et la page
     * affiche ce refus sous le champ.
     */
    it('envoie aussi une demande vide, que le serveur juge', async () => {
        const wrapper = mountPage(ForgotPassword, { dansLeDocument: true })

        wrapper.find('form').element.requestSubmit()
        await nextTick()

        expect(formPost).toHaveBeenCalledTimes(1)
        expect(openRequest.email).toBe('')
    })

    /*
     * Le navigateur ne signale plus une adresse vide ou mal formée
     * (`novalidate`) : le refus du serveur, sous le champ, est le seul retour.
     */
    it('affiche sous le champ, et l’y annonce, le refus de l’adresse par le serveur', async () => {
        const wrapper = mountPage(ForgotPassword)

        expect(refusAnnonceSous(wrapper, champDeLAdresse(wrapper))).toBeNull()

        wrapper.vm.form.errors = { email: 'Le champ adresse e-mail doit être une adresse e-mail valide.' }
        await nextTick()

        expect(champDeLAdresse(wrapper).attributes('aria-invalid')).toBe('true')
        expect(refusAnnonceSous(wrapper, champDeLAdresse(wrapper))).toBe(
            'Le champ adresse e-mail doit être une adresse e-mail valide.',
        )
    })

    it('poste l’email vers la route d’envoi du lien', async () => {
        const wrapper = mountPage(ForgotPassword)

        await submit(wrapper)

        expect(submitted()[0]).toBe('/password.email')
    })

    it('affiche la confirmation du serveur, et rien sans elle', () => {
        expect(mountPage(ForgotPassword, { props: { status: 'Lien envoyé !' } }).text()).toContain('Lien envoyé !')
        expect(mountPage(ForgotPassword).text()).not.toContain('Lien envoyé !')
    })

    it('range l’email saisi dans le champ email', async () => {
        const wrapper = mountPage(ForgotPassword)

        await typeInto(wrapper, 'Email', 'sam@example.com')

        expect(wrapper.vm.form.email).toBe('sam@example.com')
    })
})

describe('ResetPassword', () => {
    /**
     * Le serveur vérifie le lien avant d'ouvrir la page. Un lien qui vaut lui
     * donne le jeton et l'adresse chiffrée (`adresse`), opaque, qu'elle renvoie
     * sans la lire, et rien de l'adresse du compte : la personne, ou son
     * gestionnaire de mots de passe, la saisit, et le serveur la compare à
     * celle du lien.
     */
    const props = {
        token: 'jeton-du-mail',
        adresse: 'eyJpdiI6InZhbGV1ci1jaGlmZnJlZSJ9',
    }

    /** Le champ de l'identifiant, s'il y en a un. */
    const champDuCompte = (wrapper) => wrapper.find('input[autocomplete="username"]')

    it('embarque le jeton et l’adresse chiffrée reçus du lien, tels quels, et une adresse vide à saisir', () => {
        const wrapper = mountPage(ResetPassword, { props })

        expect(wrapper.vm.form.token).toBe('jeton-du-mail')
        expect(wrapper.vm.form.adresse).toBe('eyJpdiI6InZhbGV1ci1jaGlmZnJlZSJ9')
        expect(wrapper.vm.form.email).toBe('')
        expect(wrapper.vm.form).not.toHaveProperty('compte')
    })

    it('range les deux nouveaux mots de passe dans des champs distincts', async () => {
        const wrapper = mountPage(ResetPassword, { props })

        await typeInto(wrapper, 'Nouveau mot de passe', 'hunter2')
        await typeInto(wrapper, 'Confirmer le mot de passe', 'hunter2-bis')

        expect(wrapper.vm.form.password).toBe('hunter2')
        expect(wrapper.vm.form.password_confirmation).toBe('hunter2-bis')
    })

    /*
     * Un gestionnaire de mots de passe range le nouveau mot de passe sous le
     * champ `autocomplete="username"` du formulaire qu'il voit envoyer : sans
     * lui, il le rangeait sans identifiant. Le champ est vide et modifiable :
     * la page ne connaît pas l'adresse, que la personne ou son gestionnaire
     * remplit.
     */
    it('offre un champ d’adresse vide et modifiable, dans le formulaire, comme identifiant des gestionnaires de mots de passe', () => {
        const wrapper = mountPage(ResetPassword, { props })
        const libelles = wrapper.findAll('label').map((libelle) => libelle.text().replace(/\s*\*$/, ''))
        const champ = champDuCompte(wrapper)

        expect(libelles).toEqual(['Email', 'Nouveau mot de passe', 'Confirmer le mot de passe'])
        expect(champ.element.value).toBe('')
        expect(champ.attributes()).toMatchObject({ ...CHAMP_D_ADRESSE, autocomplete: 'username' })
        expect(ATTRIBUTS_DU_CHAMP_TEXTE.filter((attribut) => champ.attributes(attribut) !== undefined)).toEqual([])
        expect(wrapper.find('form').attributes('novalidate')).toBeDefined()
        expect(champ.attributes('name')).toBe('email')
        expect(champ.attributes('required')).toBeDefined()
        expect(champ.attributes('readonly')).toBeUndefined()
        expect(champ.attributes('disabled')).toBeUndefined()
        expect(champ.attributes('id')).toBe(wrapper.find('label').attributes('for'))
        expect(wrapper.find('form').element.contains(champ.element)).toBe(true)
        expect(
            wrapper.findAll('input[type="password"]').map((motDePasse) => motDePasse.attributes('autocomplete')),
        ).toEqual(['new-password', 'new-password'])
    })

    it.each(ADRESSES_QUE_SEUL_LE_NAVIGATEUR_REFUSE)(
        'envoie le nouveau mot de passe de %s, que le navigateur refuserait et que le serveur admet',
        async (adresse) => {
            const wrapper = mountPage(ResetPassword, { props, dansLeDocument: true })

            await champDuCompte(wrapper).setValue(adresse)
            await typeInto(wrapper, 'Nouveau mot de passe', 'Nouveau-mot-de-passe-2026!')
            await typeInto(wrapper, 'Confirmer le mot de passe', 'Nouveau-mot-de-passe-2026!')

            expect(champDuCompte(wrapper).element.validity.typeMismatch).toBe(true)

            wrapper.find('form').element.requestSubmit()
            await nextTick()

            expect(formPost).toHaveBeenCalledTimes(1)
            expect(submitted()[0]).toBe('/password.store')
            expect(openRequest.email).toBe(adresse)
        },
    )

    it('envoie le nouveau mot de passe sous la forme Punycode que Chromium donne d’un domaine internationalisé', async () => {
        const wrapper = mountPage(ResetPassword, { props, dansLeDocument: true })

        await champDuCompte(wrapper).setValue(DOMAINE_INTERNATIONALISE_EN_PUNYCODE)
        await typeInto(wrapper, 'Nouveau mot de passe', 'Nouveau-mot-de-passe-2026!')
        await typeInto(wrapper, 'Confirmer le mot de passe', 'Nouveau-mot-de-passe-2026!')

        expect(champDuCompte(wrapper).element.validity.valid).toBe(true)

        wrapper.find('form').element.requestSubmit()
        await nextTick()

        expect(formPost).toHaveBeenCalledTimes(1)
        expect(openRequest.email).toBe(DOMAINE_INTERNATIONALISE_EN_PUNYCODE)
    })

    /*
     * `novalidate`, comme « mot de passe oublié » : le serveur juge chaque
     * champ vide, et la page affiche chaque refus sous son champ.
     */
    it('envoie aussi un formulaire vide, que le serveur juge', async () => {
        const wrapper = mountPage(ResetPassword, { props, dansLeDocument: true })

        wrapper.find('form').element.requestSubmit()
        await nextTick()

        expect(formPost).toHaveBeenCalledTimes(1)
        expect([openRequest.email, openRequest.password, openRequest.password_confirmation]).toEqual(['', '', ''])
    })

    /*
     * Le navigateur n'impose plus `required` aux deux mots de passe
     * (`novalidate`) : chaque refus du serveur s'affiche sous son propre
     * champ, et seulement sous lui.
     */
    it.each([
        ['Nouveau mot de passe', 'password', 'Le champ mot de passe est obligatoire.'],
        [
            'Confirmer le mot de passe',
            'password_confirmation',
            'Le champ confirmation du mot de passe est obligatoire.',
        ],
    ])('affiche sous « %s », et l’y annonce, le refus de son champ par le serveur', async (libelle, cle, refus) => {
        const wrapper = mountPage(ResetPassword, { props })

        wrapper.vm.form.errors = { [cle]: refus }
        await nextTick()

        expect(champSousLeLibelle(wrapper, libelle).attributes('aria-invalid')).toBe('true')
        expect(refusAnnonceSous(wrapper, champSousLeLibelle(wrapper, libelle))).toBe(refus)
        expect(wrapper.findAll('input[aria-invalid="true"]')).toHaveLength(1)
        expect(wrapper.find('[data-testid="lien-refuse"]').exists()).toBe(false)
    })

    it('envoie l’adresse saisie avec le formulaire, à côté de la valeur chiffrée, qui ne s’affiche pas', async () => {
        const wrapper = mountPage(ResetPassword, { props })

        await champDuCompte(wrapper).setValue('Sam@Example.org')
        await submit(wrapper)

        expect(formPost).toHaveBeenCalledTimes(1)
        expect(submitted()[0]).toBe('/password.store')
        expect(openRequest.email).toBe('Sam@Example.org')
        expect(openRequest.adresse).toBe('eyJpdiI6InZhbGV1ci1jaGlmZnJlZSJ9')
        expect(openRequest.token).toBe('jeton-du-mail')
        expect(wrapper.html()).not.toContain('eyJpdiI6InZhbGV1ci1jaGlmZnJlZSJ9')
    })

    /*
     * La page ne lit aucune adresse du serveur : une prop `compte`, que le
     * serveur n'envoie plus, ne remplirait rien.
     */
    it('laisse le champ vide même si le serveur donnait une adresse : la page n’en lit aucune', () => {
        const wrapper = mountPage(ResetPassword, { props: { ...props, compte: 'sam@example.org' } })

        expect(champDuCompte(wrapper).element.value).toBe('')
        expect(wrapper.vm.form.email).toBe('')
        expect(Object.values(wrapper.vm.form)).not.toContain('sam@example.org')
    })

    it('affiche sous le champ l’erreur de validation de l’adresse', async () => {
        const wrapper = mountPage(ResetPassword, { props })

        wrapper.vm.form.errors = { email: 'Le champ adresse e-mail est obligatoire.' }
        await nextTick()

        expect(champDuCompte(wrapper).attributes('aria-invalid')).toBe('true')
        expect(wrapper.text()).toContain('Le champ adresse e-mail est obligatoire.')
        expect(wrapper.find('[data-testid="lien-refuse"]').exists()).toBe(false)
    })

    it('poste vers la route de stockage du mot de passe', async () => {
        const wrapper = mountPage(ResetPassword, { props })

        await submit(wrapper)

        expect(submitted()[0]).toBe('/password.store')
    })

    it('garde le jeton, l’adresse chiffrée et l’adresse saisie quand la requête retombe, et n’efface que les mots de passe', async () => {
        const wrapper = mountPage(ResetPassword, { props })
        await champDuCompte(wrapper).setValue('sam@example.org')
        wrapper.vm.form.password = 'hunter2'
        wrapper.vm.form.password_confirmation = 'hunter3'

        await submit(wrapper)
        submitted()[1].onFinish()
        await nextTick()

        // Both boxes, not just the first: a rejected password left sitting in
        // the confirmation field makes the next attempt fail on a mismatch the
        // user cannot see, since the box above it is now empty. The token and
        // the encrypted address stay: without them, the next attempt could
        // only be refused.
        expect(wrapper.vm.form.token).toBe('jeton-du-mail')
        expect(wrapper.vm.form.adresse).toBe('eyJpdiI6InZhbGV1ci1jaGlmZnJlZSJ9')
        expect([wrapper.vm.form.password, wrapper.vm.form.password_confirmation]).toEqual(['', ''])
        expect(wrapper.vm.form.email).toBe('sam@example.org')
        expect(champDuCompte(wrapper).element.value).toBe('sam@example.org')
    })

    it('montre le refus d’un envoi en tête, avec le chemin d’une nouvelle demande, et rien sans refus', async () => {
        const wrapper = mountPage(ResetPassword, { props })

        expect(wrapper.find('[data-testid="lien-refuse"]').exists()).toBe(false)

        wrapper.vm.form.errors = { token: 'Ce jeton de réinitialisation du mot de passe n’est pas valide.' }
        await nextTick()

        const refus = wrapper.find('[data-testid="lien-refuse"]')
        expect(refus.find('[role="alert"] p').text()).toBe(
            'Ce jeton de réinitialisation du mot de passe n’est pas valide.',
        )
        expect(refus.find('a').attributes('href')).toBe('/password.request')
        expect(refus.find('a').text()).toBe('Demander un nouveau lien')
    })

    /*
     * Un lien refusé dès l'ouverture (jeton faux ou périmé, lien d'avant le
     * chiffrement) ne reçoit ni jeton, ni valeur chiffrée, ni adresse : la page
     * le dit tout de suite, et n'offre pas de formulaire voué au refus.
     */
    it('dit dès l’ouverture qu’un lien refusé ne vaut pas, sans formulaire ni compte', () => {
        const wrapper = mountPage(ResetPassword, {
            props: { lienRefuse: 'Ce jeton de réinitialisation du mot de passe n’est pas valide.' },
        })
        const refus = wrapper.find('[data-testid="lien-refuse"]')

        expect(refus.find('[role="alert"] p').text()).toBe(
            'Ce jeton de réinitialisation du mot de passe n’est pas valide.',
        )
        expect(refus.find('a').attributes('href')).toBe('/password.request')
        expect(refus.find('a').text()).toBe('Demander un nouveau lien')
        expect(wrapper.find('form').exists()).toBe(false)
        expect(wrapper.find('input').exists()).toBe(false)
        expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
    })
})

describe('ConfirmPassword', () => {
    it('nomme ses champs de mot de passe, que les gestionnaires reconnaissent', () => {
        expect(mountPage(ConfirmPassword).find('input[type="password"]').attributes('name')).toBe('password')
        expect(
            mountPage(ResetPassword, { props: { token: 't', adresse: 'a' } })
                .find('input[type="email"]')
                .attributes('name'),
        ).toBe('email')
        expect(
            mountPage(ResetPassword, { props: { token: 't', adresse: 'a' } })
                .findAll('input[type="password"]')
                .map((champ) => champ.attributes('name')),
        ).toEqual(['password', 'password_confirmation'])
        expect(mountPage(ForgotPassword).find('input[type="email"]').attributes('name')).toBe('email')
    })

    it('poste vers la route de confirmation', async () => {
        const wrapper = mountPage(ConfirmPassword)

        await submit(wrapper)

        expect(submitted()[0]).toBe('/password.confirm')
    })

    it('vide le mot de passe quand la requête retombe', async () => {
        const wrapper = mountPage(ConfirmPassword)
        await typeInto(wrapper, 'Mot de passe', 'hunter2')

        expect(wrapper.vm.form.password).toBe('hunter2')

        await submit(wrapper)
        submitted()[1].onFinish()
        await nextTick()

        // Nothing else to keep here — leaving the password behind would hand the
        // next person at the machine a pre-filled security gate.
        expect(wrapper.vm.form.password).toBe('')
    })
})

describe('VerifyEmail', () => {
    it('poste vers la route de renvoi', async () => {
        const wrapper = mountPage(VerifyEmail)

        await submit(wrapper)

        expect(submitted()[0]).toBe('/verification.send')
    })

    it('ne confirme l’envoi que pour le statut que Laravel envoie vraiment', () => {
        const sent = mountPage(VerifyEmail, { props: { status: 'verification-link-sent' } })
        const other = mountPage(VerifyEmail, { props: { status: 'passwords.sent' } })
        const none = mountPage(VerifyEmail)

        expect(sent.text()).toContain('Un nouveau lien de vérification a été envoyé')
        expect(other.text()).not.toContain('Un nouveau lien de vérification a été envoyé')
        expect(none.text()).not.toContain('Un nouveau lien de vérification a été envoyé')
    })

    /*
     * Aucun lien ne part à une adresse que la messagerie ne sait pas écrire
     * (#2075) : la page ne dit pas qu'il est parti, et renvoie au profil, où
     * changer d'adresse.
     */
    it('dit qu’aucun lien ne part à une adresse que la messagerie n’écrit pas, et renvoie au profil', () => {
        const refusee = mountPage(VerifyEmail, { props: { status: 'adresse-que-la-messagerie-n-ecrit-pas' } })
        const envoyee = mountPage(VerifyEmail, { props: { status: 'verification-link-sent' } })
        const avis = refusee.find('[data-testid="adresse-que-la-messagerie-n-ecrit-pas"]')

        expect(avis.attributes('role')).toBe('status')
        expect(avis.text()).toContain('Notre messagerie ne sait pas écrire à ton adresse')
        expect(avis.find('a').attributes('href')).toBe('/profile.edit')
        expect(refusee.text()).not.toContain('Un nouveau lien de vérification a été envoyé')
        expect(envoyee.find('[data-testid="adresse-que-la-messagerie-n-ecrit-pas"]').exists()).toBe(false)
    })

    /*
     * Un compte qui n'a pas encore vérifié son adresse peut déjà activer le
     * push depuis son profil : sa déconnexion détache l'appareil comme les
     * autres (#1926). Un bouton sans adresse, que le navigateur ne peut pas
     * préfetcher, et qui ne soumet pas le formulaire de renvoi qui l'entoure.
     */
    it('déconnecte par seDeconnecter, pas par un lien que le navigateur peut préfetcher', async () => {
        const wrapper = mountPage(VerifyEmail)
        const logout = wrapper.findAll('button').find((bouton) => bouton.text() === 'Se déconnecter')

        expect(logout.attributes('type')).toBe('button')
        expect(wrapper.find('a[href="/logout"]').exists()).toBe(false)

        await logout.trigger('click')

        expect(seDeconnecter).toHaveBeenCalledTimes(1)
        expect(formPost).not.toHaveBeenCalled()
    })
})
