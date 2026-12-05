<?php

declare(strict_types=1);

use PHPUnit\Framework\Assert;

/*
 * PHPStan n'a plus de baseline, et il n'en reprend pas.
 *
 * Le baseline masquait jusqu'a 821 erreurs, dont 630 dans tests/ : deux
 * `assertTrue(true)` qui jetaient la mesure d'un test de performance (#1479), et
 * des services ou la campagne de mutation a trouve de vrais defauts. Le cliquet
 * qui le tenait ne pouvait que ralentir la derive ; il est tombe a zero (#2547),
 * et ce garde ferme la porte : une erreur nouvelle se corrige, elle ne se range
 * pas dans un fichier.
 */

it('ne garde aucun fichier de baseline PHPStan', function (): void {
    expect(glob(base_path('phpstan-baseline*.neon')))->toBe([]);
});

it('n’inclut aucun baseline depuis phpstan.neon', function (): void {
    $config = file_get_contents(base_path('phpstan.neon'));

    Assert::assertIsString($config);

    expect(str_contains($config, 'baseline'))->toBeFalse();
});
