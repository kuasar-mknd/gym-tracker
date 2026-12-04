<?php

declare(strict_types=1);

namespace App\Services\Diagnostic\Projections;

use App\Services\Diagnostic\ValeurLue;
use Illuminate\Support\Collection;
use stdClass;

/**
 * Ce que le diagnostic dit d'une colonne de mesures en millisecondes : combien
 * de lignes l'ont mesurée, sa médiane et son 95e centile, au rang le plus
 * proche (une valeur qui a été mesurée, jamais une moyenne de deux). Une
 * colonne que personne n'a mesurée rend `null` partout.
 */
final class DistributionDesMesures
{
    /**
     * @param  Collection<int, stdClass>  $lignes
     * @return array{mesures: int, mediane_ms: int|null, p95_ms: int|null}
     */
    public static function de(Collection $lignes, string $colonne): array
    {
        $valeurs = $lignes
            ->map(static fn (stdClass $ligne): ?int => ValeurLue::entier($ligne->{$colonne} ?? null))
            ->filter(static fn (?int $valeur): bool => $valeur !== null)
            ->sort()
            ->values();

        return [
            'mesures' => $valeurs->count(),
            'mediane_ms' => self::rang($valeurs, 50),
            'p95_ms' => self::rang($valeurs, 95),
        ];
    }

    /**
     * @param  Collection<int, int>  $valeurs  triées, sans `null`
     */
    private static function rang(Collection $valeurs, int $centile): ?int
    {
        return $valeurs->get(max((int) ceil($valeurs->count() * $centile / 100) - 1, 0));
    }
}
