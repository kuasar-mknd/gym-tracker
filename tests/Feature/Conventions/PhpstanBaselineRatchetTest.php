<?php

declare(strict_types=1);

use PHPUnit\Framework\Assert;

/*
 * PHPStan n'a plus de baseline, et ce qui pourrait en tenir lieu ne grossit pas.
 *
 * Le baseline masquait jusqu'a 821 erreurs, dont 630 dans tests/ : deux
 * `assertTrue(true)` qui jetaient la mesure d'un test de performance (#1479), et
 * des services ou la campagne de mutation a trouve de vrais defauts. Il est
 * tombe a zero (#2547). Fermer le seul nom `phpstan-baseline.neon` laisserait
 * trois autres portes : une entree `ignoreErrors`, un chemin `excludePaths`, un
 * commentaire d'ignorance dans le code. Chacune est comptee ici, avec un plafond egal
 * au compte actuel : il ne peut que baisser, et monter exige une decision
 * visible en revue.
 *
 * La configuration se lit par sections, pas par recherche de texte : un
 * commentaire qui parle de baseline ne fait rien echouer.
 */

const PHPSTAN_IGNORE_ERRORS_MAX = 16;
const PHPSTAN_EXCLUDE_PATHS_MAX = 0;
const PHPSTAN_IGNORE_COMMENTS_MAX = 11;

/**
 * Les elements (`- ...`) d'une cle de premier niveau de `parameters` ou de `includes`.
 *
 * @return list<string>
 */
function phpstanConfigItems(string $section): array
{
    $config = file_get_contents(base_path('phpstan.neon'));
    Assert::assertIsString($config);

    $items = [];
    $inSection = false;

    foreach (explode("\n", $config) as $line) {
        $nu = trim($line);

        if ($nu === '' || str_starts_with($nu, '#')) {
            continue;
        }

        if (preg_match('/^( {0,4})([A-Za-z]+):\s*$/', $line, $m) === 1) {
            $inSection = $m[2] === $section;

            continue;
        }

        if ($inSection && preg_match('/^ {4,8}- (.+)$/', $line, $m) === 1) {
            $items[] = trim($m[1]);
        }
    }

    return $items;
}

it('ne garde aucun fichier de baseline PHPStan', function (): void {
    expect(glob(base_path('phpstan-baseline*.neon')))->toBe([]);
});

it('n’inclut aucun baseline depuis phpstan.neon', function (): void {
    $inclus = phpstanConfigItems('includes');

    expect($inclus)->not->toBeEmpty()
        ->and(array_values(array_filter($inclus, static fn (string $chemin): bool => str_contains($chemin, 'baseline'))))->toBe([]);
});

it('ne laisse pas grossir les entrées ignoreErrors de phpstan.neon', function (): void {
    $entrees = array_values(array_filter(
        phpstanConfigItems('ignoreErrors'),
        static fn (string $item): bool => str_starts_with($item, 'identifier:') || str_starts_with($item, 'message:'),
    ));

    expect(count($entrees))->toBeLessThanOrEqual(PHPSTAN_IGNORE_ERRORS_MAX, 'Une erreur nouvelle se corrige ; elle ne s’ignore pas.');
});

it('ne laisse pas grossir les chemins exclus de l’analyse PHPStan', function (): void {
    expect(count(phpstanConfigItems('excludePaths')))->toBeLessThanOrEqual(PHPSTAN_EXCLUDE_PATHS_MAX);
});

it('ne laisse pas grossir les @phpstan-ignore du code', function (): void {
    $total = 0;

    foreach (['app', 'database', 'tests'] as $dossier) {
        $fichiers = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(base_path($dossier), FilesystemIterator::SKIP_DOTS));

        foreach ($fichiers as $fichier) {
            if (! $fichier instanceof SplFileInfo || $fichier->getExtension() !== 'php' || $fichier->getRealPath() === __FILE__) {
                continue;
            }

            $total += substr_count((string) file_get_contents($fichier->getPathname()), '@phpstan-ignore');
        }
    }

    expect($total)->toBeLessThanOrEqual(PHPSTAN_IGNORE_COMMENTS_MAX);
});
