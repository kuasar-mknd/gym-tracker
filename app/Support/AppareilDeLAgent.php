<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Ce qu'on garde d'un en-tête `User-Agent` : la famille du navigateur et du
 * système, rien de la version ni du modèle. Le reste de l'en-tête n'est
 * jamais écrit.
 */
final class AppareilDeLAgent
{
    /**
     * Les navigateurs, du plus précis au moins : Chrome, Firefox et Edge sur
     * iOS se disent d'abord par leur propre marque, et tous se disent Safari.
     *
     * @var array<string, string>
     */
    private const array NAVIGATEURS = [
        '#EdgiOS|EdgA|Edg/#' => 'Edge',
        '#OPR/|OPiOS#' => 'Opera',
        '#FxiOS|Firefox/#' => 'Firefox',
        '#CriOS|Chrome/#' => 'Chrome',
        '#Safari/#' => 'Safari',
    ];

    /** @var array<string, string> */
    private const array SYSTEMES = [
        '#iPhone|iPad|iPod#' => 'iOS',
        '#Android#' => 'Android',
        '#Windows#' => 'Windows',
        '#Macintosh|Mac OS X#' => 'macOS',
        '#Linux|X11#' => 'Linux',
    ];

    public static function decrire(?string $agent): ?string
    {
        if ($agent === null || $agent === '') {
            return null;
        }

        return self::famille(self::NAVIGATEURS, $agent).' · '.self::famille(self::SYSTEMES, $agent);
    }

    /**
     * La valeur si c'est l'une de celles que `decrire()` peut rendre, sinon
     * `null` : la liste est fermée par les deux tables.
     */
    public static function reconnaitre(mixed $valeur): ?string
    {
        foreach ([...array_values(self::NAVIGATEURS), 'Autre'] as $navigateur) {
            foreach ([...array_values(self::SYSTEMES), 'Autre'] as $systeme) {
                if ($valeur === $navigateur.' · '.$systeme) {
                    return $valeur;
                }
            }
        }

        return null;
    }

    /** @param  array<string, string>  $familles */
    private static function famille(array $familles, string $agent): string
    {
        foreach ($familles as $motif => $nom) {
            if (preg_match($motif, $agent) === 1) {
                return $nom;
            }
        }

        return 'Autre';
    }
}
