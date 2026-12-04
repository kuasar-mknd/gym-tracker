<?php

declare(strict_types=1);

use App\Services\Diagnostic\Projections\DistributionDesMesures;
use Illuminate\Support\Collection;

/*
 * La médiane et le 95e centile d'une colonne de mesures, au rang le plus
 * proche : une valeur mesurée, jamais une moyenne, et rien d'inventé quand
 * personne n'a mesuré.
 */

/**
 * @param  array<int|string, mixed>  $valeurs
 * @return Collection<int, stdClass>
 */
function distributionDesLignes(array $valeurs): Collection
{
    $lignes = new Collection();

    foreach ($valeurs as $valeur) {
        $ligne = new stdClass();
        $ligne->mesure_ms = $valeur;
        $lignes->push($ligne);
    }

    return $lignes;
}

/**
 * @return Collection<int, stdClass>
 */
function distributionDesLignesSansMesure(): Collection
{
    $ligne = new stdClass();
    $ligne->autre = 3;

    return new Collection([$ligne]);
}

it('rend la médiane et le 95e centile au rang le plus proche', function (array $valeurs, array $attendu): void {
    expect(DistributionDesMesures::de(distributionDesLignes($valeurs), 'mesure_ms'))->toBe($attendu);
})->with([
    'une valeur' => [[1_500], ['mesures' => 1, 'mediane_ms' => 1_500, 'p95_ms' => 1_500]],
    'deux valeurs' => [[1_000, 3_000], ['mesures' => 2, 'mediane_ms' => 1_000, 'p95_ms' => 3_000]],
    'trois valeurs, dans le désordre' => [[300, 100, 200], ['mesures' => 3, 'mediane_ms' => 200, 'p95_ms' => 300]],
    'vingt valeurs' => [range(100, 2_000, 100), ['mesures' => 20, 'mediane_ms' => 1_000, 'p95_ms' => 1_900]],
    'onze valeurs' => [range(1, 11), ['mesures' => 11, 'mediane_ms' => 6, 'p95_ms' => 11]],
    'cent valeurs' => [range(1, 100), ['mesures' => 100, 'mediane_ms' => 50, 'p95_ms' => 95]],
    'cent un valeurs' => [range(1, 101), ['mesures' => 101, 'mediane_ms' => 51, 'p95_ms' => 96]],
]);

it('ignore ce qui n’est pas un entier, et rend null partout sans aucune mesure', function (): void {
    expect(DistributionDesMesures::de(distributionDesLignes([null, 'texte', 12.5, 400, '600', null]), 'mesure_ms'))->toBe(['mesures' => 2, 'mediane_ms' => 400, 'p95_ms' => 600])
        ->and(DistributionDesMesures::de(distributionDesLignes([null, null]), 'mesure_ms'))->toBe(['mesures' => 0, 'mediane_ms' => null, 'p95_ms' => null])
        ->and(DistributionDesMesures::de(distributionDesLignes([]), 'mesure_ms'))->toBe(['mesures' => 0, 'mediane_ms' => null, 'p95_ms' => null])
        ->and(DistributionDesMesures::de(distributionDesLignesSansMesure(), 'mesure_ms'))->toBe(['mesures' => 0, 'mediane_ms' => null, 'p95_ms' => null]);
});

it('compte la valeur zéro comme une mesure', function (): void {
    expect(DistributionDesMesures::de(distributionDesLignes([0, 0, 10]), 'mesure_ms'))->toBe(['mesures' => 3, 'mediane_ms' => 0, 'p95_ms' => 10]);
});
