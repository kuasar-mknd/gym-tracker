import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
    plugins: [vue()],
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./resources/js', import.meta.url)),
            'virtual:pwa-register': fileURLToPath(new URL('./tests/js/support/pwaRegister.js', import.meta.url)),
        },
    },
    test: {
        environment: 'jsdom',
        globals: true,
        setupFiles: ['./vitest.setup.js'],
        /*
         * Git worktrees live under .claude/worktrees/, inside the project, so the
         * default discovery walked into them and ran every branch's copy of the
         * suite alongside this one: 2340 tests instead of 1050, and 768 "failures"
         * from files that were edited on another branch. Coverage measured from
         * that is meaningless, and a suite that is red for reasons nobody can act
         * on is a suite people stop reading.
         *
         * CI never saw it — worktrees only exist on a developer's machine — which
         * is exactly why it survived.
         *
         * vendor/ suit la même logique : Livewire, Ziggy et le site de PHPStan y
         * livrent leurs propres *.spec.js, et `npx vitest run` échouait en local
         * dès le premier, faute de leurs dépendances. Le job de la CI n'installe
         * pas vendor/, d'où le même silence.
         */
        exclude: ['**/node_modules/**', '**/dist/**', '.claude/**', 'vendor/**'],
        coverage: {
            provider: 'v8',
            /*
             * `include` is what makes this number honest. Vitest 3 dropped
             * `coverage.all`, so without it the denominator is only the files a test
             * already imported — the same suite then reports 71% instead of 24%,
             * because the 120 files nobody tests are simply absent from the maths.
             */
            include: ['resources/js/**/*.{js,vue}'],
            exclude: ['resources/js/ziggy*.js'],
            reporter: ['text-summary', 'html'],
            /*
             * Pinned to what the suite measures: 100 %. This is a ratchet and there
             * is no slack left to spend. A line nothing can reach carries a
             * `v8 ignore` hint that says why; any other new line needs a test.
             */
            thresholds: {
                statements: 100,
                branches: 100,
                functions: 100,
                lines: 100,
            },
        },
    },
})
