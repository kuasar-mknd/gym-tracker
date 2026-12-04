<?php

declare(strict_types=1);

namespace App\Support;

use Symfony\Component\Finder\Finder;

/**
 * Les noms des composants de page d'Inertia (`Workouts/Show`, `Stats/Index`),
 * lus des fichiers de `resources/js/Pages` : le vocabulaire fermé des pages
 * que le journal des navigations lentes accepte, sans rien de ce que le
 * client écrit de lui-même. Un nom ne porte jamais d'identifiant.
 *
 * Le dossier part dans l'image de production avec le reste du dépôt. La
 * liste est lue une fois par processus : elle ne change qu'avec le code.
 */
final class PagesConnues
{
    /** @var list<string>|null */
    private static ?array $noms = null;

    /** @return list<string> */
    public static function noms(): array
    {
        if (self::$noms !== null) {
            return self::$noms;
        }

        $dossier = resource_path('js/Pages');
        $noms = [];

        if (is_dir($dossier)) {
            foreach (Finder::create()->files()->in($dossier)->name('*.vue') as $fichier) {
                $noms[] = str_replace('\\', '/', substr($fichier->getRelativePathname(), 0, -4));
            }
        }

        sort($noms);

        return self::$noms = $noms;
    }
}
