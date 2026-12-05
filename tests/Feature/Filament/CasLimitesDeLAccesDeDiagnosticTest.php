<?php

declare(strict_types=1);

use App\Filament\Pages\AccesDeDiagnostic;
use App\Models\Admin;
use Illuminate\Support\Facades\Cache;

it('ne lit aucun secret chez un administrateur qui n a pas chargé la colonne', function (): void {
    $secret = new ReflectionMethod(AccesDeDiagnostic::class, 'secretTotp');

    expect($secret->invoke(null, new Admin()))->toBe('');
});

it('ne retient aucune portee quand la saisie n est pas une liste', function (): void {
    $portees = new ReflectionMethod(AccesDeDiagnostic::class, 'portees');

    expect($portees->invoke(null, 'sante'))->toBe([]);
});

it('ne rend rien d un affichage dont le contenu ne se dechiffre pas', function (): void {
    $cle = new ReflectionMethod(AccesDeDiagnostic::class, 'cleDeLAffichage');
    $contenu = new ReflectionMethod(AccesDeDiagnostic::class, 'contenuAffiche');
    /** @var string $clef */
    $clef = $cle->invoke(null, 'abc');
    Cache::put($clef, 'pas un chiffre', 600);

    expect($contenu->invoke(new AccesDeDiagnostic(), 'abc'))->toBeNull();
});
