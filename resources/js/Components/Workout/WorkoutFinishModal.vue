<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import Modal from '@/Components/UI/Modal.vue'
import GlassButton from '@/Components/UI/GlassButton.vue'
import GlassInput from '@/Components/UI/GlassInput.vue'
import GlassSegmented from '@/Components/UI/GlassSegmented.vue'
import ChiffresDeLaSeance from '@/Components/Workout/ChiffresDeLaSeance.vue'
import ListeDesRecords from '@/Components/Workout/ListeDesRecords.vue'
import { recordsDeLaSeance } from '@/Utils/recordsDeLaSeance'
import { formatToLocalISO } from '@/Utils/date'
import { estUneSeanceOubliee, finProposeeDUneSeance, jourEtHeure } from '@/Utils/seanceOubliee'

/**
 * La question « Terminer la séance ? » (#1961, #2049).
 *
 * Sans réseau, la fin entre en file à l'heure du geste, et la séance se montre
 * close sur sa page : la modale n'a rien à dire d'une fin non confirmée. Elle
 * ne dit que ce qui empêche de terminer : une modification encore en route
 * vers le serveur, qui arriverait sinon après la fin et serait refusée.
 *
 * Une séance oubliée, ouverte depuis plus de douze heures (#2319), propose
 * « Terminer à l'heure de la dernière série saisie » (à défaut, celle de son
 * démarrage), ou une heure choisie, jamais avant le début ni dans le futur. La confirmation
 * porte alors l'heure retenue (un instant ISO) ; sans proposition, elle ne
 * porte rien, et la fin est celle du geste.
 */
const props = defineProps({
    show: { type: Boolean, required: true },
    /** Les modifications encore en route vers le serveur à la dernière tentative : la séance ne se ferme pas sans elles (#1961). */
    enAttente: { type: Number, default: 0 },
    /**
     * La clôture attend que les modifications partent : « Confirmer » le montre, et n'est pas rappuyable.
     * « Annuler », le fond ou Échap l'abandonnent (`close`) : la séance reste ouverte.
     */
    enCours: { type: Boolean, default: false },
    /** La séance qu'on termine : son début et ses séries disent si elle est oubliée, et à quelle heure la clore. */
    seance: { type: Object, default: null },
})

const emit = defineEmits(['close', 'confirm'])

/** Le focus arrive sur Annuler : une touche Entrée distraite ne termine pas la séance. */
const annuler = ref(null)

watch(
    () => props.show,
    async (ouvert) => {
        if (ouvert) {
            await nextTick()
            annuler.value?.$el?.focus()
        }
    },
    { immediate: true },
)

/** Le début de la séance (instant ISO) : la fin choisie ne le précède pas. */
const debut = ref(null)

/**
 * Pour une séance oubliée : l'heure de sa dernière série saisie (instant ISO),
 * ou son début. Null sinon. Lue à l'ouverture de la question, pas à chaque rendu.
 */
const finProposee = ref(null)

/** La proposition vient d'une série saisie ; faux, c'est l'heure de démarrage de la séance. */
const depuisUneSerie = ref(true)

const oubliee = computed(() => finProposee.value !== null)

const choixPossibles = computed(() => [
    { value: 'derniere', label: depuisUneSerie.value ? 'Dernière série saisie' : 'Heure de démarrage' },
    { value: 'autre', label: 'Autre heure' },
])

const choix = ref('derniere')
const heureChoisie = ref('')

/** Maintenant, à l'ouverture : la borne haute du champ. */
const maintenant = ref(new Date())

/** L'horloge de la comparaison au futur : une heure future devient passée sans que le champ change. */
const horloge = ref(Date.now())
let tic = null
const arreterLHorloge = () => clearInterval(tic)
onUnmounted(arreterLHorloge)

watch(
    () => props.show,
    (ouverte) => {
        arreterLHorloge()

        if (!ouverte) {
            return
        }

        horloge.value = Date.now()
        tic = setInterval(() => (horloge.value = Date.now()), 5_000)

        choix.value = 'derniere'
        maintenant.value = new Date()
        debut.value = props.seance?.started_at ?? null
        const proposition = estUneSeanceOubliee(debut.value, maintenant.value)
            ? finProposeeDUneSeance(props.seance, maintenant.value)
            : null

        finProposee.value = proposition?.instant ?? null
        depuisUneSerie.value = proposition?.serie ?? true
        heureChoisie.value = finProposee.value === null ? '' : formatToLocalISO(finProposee.value)
    },
    { immediate: true },
)

const minimum = computed(() => formatToLocalISO(debut.value))
const maximum = computed(() => formatToLocalISO(maintenant.value))

/** L'heure choisie à la main, quand elle ne tient pas entre le début et maintenant. */
const erreurDeLHeure = computed(() => {
    if (!oubliee.value || choix.value !== 'autre') {
        return ''
    }

    const heure = new Date(heureChoisie.value)

    if (heureChoisie.value === '' || isNaN(heure.getTime())) {
        return 'Choisis une date et une heure.'
    }

    if (heure < new Date(minimum.value)) {
        return 'La fin ne peut pas précéder le début de la séance.'
    }

    // Comparée à l'horloge, pas à l'instant de l'ouverture.
    return heure.getTime() > horloge.value ? 'La fin ne peut pas être dans le futur.' : ''
})

/** La fin que la durée suppose : l'heure proposée ou choisie d'une séance oubliée, sinon maintenant. */
const finDesChiffres = computed(() => {
    if (oubliee.value && choix.value === 'derniere') {
        return finProposee.value
    }

    if (oubliee.value && erreurDeLHeure.value === '') {
        return heureChoisie.value
    }

    return horloge.value
})

const records = computed(() => recordsDeLaSeance(props.seance))
const titreDesRecords = computed(() =>
    records.value.length === 1 ? '1 record battu' : `${records.value.length} records battus`,
)

const confirmer = () => {
    if (!oubliee.value) {
        emit('confirm')

        return
    }

    /* v8 ignore next 3 -- « Enregistrer » est désactivé tant que l'heure est refusée : aucun clic n'arrive ici */
    if (erreurDeLHeure.value !== '') {
        return
    }

    /*
     * Le champ ne garde que la minute : choisir la minute du début, qui a des
     * secondes, donnerait une fin d'avant lui, que le serveur refuse. La fin
     * ne précède jamais le début.
     */
    const heure = new Date(choix.value === 'derniere' ? finProposee.value : heureChoisie.value)
    const premiere = new Date(debut.value)

    emit('confirm', (heure < premiere ? premiere : heure).toISOString())
}

const avisDAttente = computed(() =>
    props.enAttente > 1
        ? `${props.enAttente} modifications sont encore en route vers le serveur. La séance reste ouverte : réessaie dans un instant.`
        : 'Une modification est encore en route vers le serveur. La séance reste ouverte : réessaie dans un instant.',
)
</script>

<template>
    <Modal
        :show="show"
        position="feuille"
        max-width="sm"
        aria-labelledby="finish-workout-modal-title"
        @close="emit('close')"
    >
        <div class="pb-feuille-6 px-6 pt-1">
            <h3 id="finish-workout-modal-title" class="titre-plat mb-6" dusk="finish-workout-modal-title">
                {{ seance?.name || 'Terminer la séance' }}
            </h3>
            <ChiffresDeLaSeance :seance="seance" :fin="finDesChiffres" />
            <ListeDesRecords :records="records" :titre="titreDesRecords" dusk="finish-workout-records" />
            <p
                v-if="enCours"
                role="status"
                class="text-text-muted mb-6 text-sm font-medium"
                dusk="finish-workout-sending"
            >
                Envoi des modifications en attente…
            </p>
            <p
                v-else-if="enAttente > 0"
                role="status"
                class="bg-accent-danger/10 text-accent-danger-deep mb-6 rounded-xl p-3 text-sm font-bold"
                dusk="finish-workout-pending"
            >
                {{ avisDAttente }}
            </p>
            <div v-if="oubliee" class="mb-6 space-y-4 text-left" dusk="finish-workout-forgotten">
                <p class="text-text-muted text-sm font-medium">
                    Cette séance est ouverte depuis le {{ jourEtHeure(debut) }}.
                </p>
                <GlassSegmented v-model="choix" :options="choixPossibles" label="Heure de fin" bloc />
                <p
                    v-if="choix === 'derniere'"
                    class="text-text-main text-sm font-medium"
                    dusk="finish-workout-proposed"
                >
                    {{ depuisUneSerie ? 'Dernière série' : 'Démarrage' }} : {{ jourEtHeure(finProposee) }}
                </p>
                <GlassInput
                    v-else
                    v-model="heureChoisie"
                    type="datetime-local"
                    label="Heure de fin"
                    :min="minimum"
                    :max="maximum"
                    :error="erreurDeLHeure"
                    dusk="finish-workout-end-input"
                />
            </div>
            <div class="flex flex-col gap-3">
                <GlassButton
                    variant="accent"
                    id="confirm-finish-button"
                    dusk="confirm-finish-button"
                    :loading="enCours"
                    :disabled="erreurDeLHeure !== ''"
                    @click="confirmer"
                    class="bouton-de-bilan w-full"
                >
                    Enregistrer
                </GlassButton>
                <GlassButton ref="annuler" variant="secondary" @click="emit('close')" class="bouton-de-bilan w-full">
                    Reprendre
                </GlassButton>
            </div>
        </div>
    </Modal>
</template>
