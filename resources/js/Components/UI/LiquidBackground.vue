<script setup>
/**
 * Les lueurs du fond. Floues d'avance : leurs arrêts suivent le profil du
 * flou, comme ceux de liquid-bg-1 et liquid-bg-2 dans app.css.
 */
defineProps({
    variant: {
        type: String,
        default: 'default', // default | violet-bleu | subtle
    },
})
</script>

<template>
    <div class="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <!-- Default: orange / bleu -->
        <template v-if="variant === 'default'">
            <div class="liquid-bg-1"></div>
            <div class="liquid-bg-2"></div>
        </template>

        <!-- Violet et bleu, pour les statistiques -->
        <template v-else-if="variant === 'violet-bleu'">
            <div
                class="absolute top-[-10%] left-[-10%] -m-[300px] size-[1200px]"
                style="
                    background: radial-gradient(
                        circle closest-side,
                        rgb(from var(--color-accent-tertiary) r g b / 0.116) 0%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.109) 10%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.09) 20%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.064) 30%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.039) 40%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.02) 50%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.008) 60%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.003) 70%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.001) 80%,
                        rgb(from var(--color-accent-tertiary) r g b / 0) 90%
                    );
                "
            ></div>
            <div
                class="absolute right-[-10%] bottom-[10%] -m-[300px] size-[1200px]"
                style="
                    background: radial-gradient(
                        circle closest-side,
                        rgb(from var(--color-category-core) r g b / 0.087) 0%,
                        rgb(from var(--color-category-core) r g b / 0.082) 10%,
                        rgb(from var(--color-category-core) r g b / 0.067) 20%,
                        rgb(from var(--color-category-core) r g b / 0.048) 30%,
                        rgb(from var(--color-category-core) r g b / 0.029) 40%,
                        rgb(from var(--color-category-core) r g b / 0.015) 50%,
                        rgb(from var(--color-category-core) r g b / 0.006) 60%,
                        rgb(from var(--color-category-core) r g b / 0.002) 70%,
                        rgb(from var(--color-category-core) r g b / 0) 80%
                    );
                "
            ></div>
        </template>

        <!-- Subtle for content-heavy pages -->
        <template v-else-if="variant === 'subtle'">
            <div
                class="absolute top-[-5%] right-[-5%] -m-[360px] size-[1120px]"
                style="
                    background: radial-gradient(
                        circle closest-side,
                        rgb(from var(--color-accent-tertiary) r g b / 0.032) 0%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.029) 10%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.023) 20%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.016) 30%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.009) 40%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.005) 50%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.002) 60%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.001) 70%,
                        rgb(from var(--color-accent-tertiary) r g b / 0) 80%
                    );
                "
            ></div>
            <div
                class="absolute bottom-[20%] left-[-5%] -m-[300px] size-[900px]"
                style="
                    background: radial-gradient(
                        circle closest-side,
                        rgb(from var(--color-accent-tertiary) r g b / 0.027) 0%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.025) 10%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.02) 20%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.014) 30%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.008) 40%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.004) 50%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.002) 60%,
                        rgb(from var(--color-accent-tertiary) r g b / 0.001) 70%,
                        rgb(from var(--color-accent-tertiary) r g b / 0) 80%
                    );
                "
            ></div>
        </template>
    </div>
</template>
