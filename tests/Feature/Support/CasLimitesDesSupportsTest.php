<?php

declare(strict_types=1);

use App\Models\Casts\InstantAvecSonDecalage;
use App\Support\Charte;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;

afterEach(function (): void {
    app()->detectEnvironment(fn (): string => 'testing');
});

it('relit la feuille quand le cache de la charte est en panne', function (): void {
    $attendue = Charte::tous();
    app()->detectEnvironment(fn (): string => 'production');
    Cache::shouldReceive('rememberForever')->once()->andThrow(new RuntimeException('cache muet'));

    expect(Charte::tous())->toBe($attendue);
});

it('refuse de lire une charte introuvable', function (): void {
    $depot = sys_get_temp_dir().'/depot-sans-charte-'.bin2hex(random_bytes(6));
    $original = base_path();
    File::ensureDirectoryExists($depot.'/resources/css');

    try {
        app()->setBasePath($depot);

        expect(fn (): string => Charte::feuille())->toThrow(RuntimeException::class, 'La charte est introuvable ou illisible');
    } finally {
        app()->setBasePath($original);
        File::deleteDirectory($depot);
    }
});

it('rend la valeur telle quelle quand l alias nomme un jeton absent', function (): void {
    $resoudre = new ReflectionMethod(Charte::class, 'resoudre');

    expect($resoudre->invoke(null, 'var(--color-absent)', ['autre' => '#fff']))->toBe('var(--color-absent)');
});

it('cesse de suivre des alias au sixieme saut', function (): void {
    $resoudre = new ReflectionMethod(Charte::class, 'resoudre');
    $bruts = [];

    foreach (range(1, 7) as $rang) {
        $bruts['a'.$rang] = 'var(--color-a'.($rang + 1).')';
    }

    expect($resoudre->invoke(null, 'var(--color-a1)', $bruts))->toBe('var(--color-a6)');
});

it('relit comme le cast datetime une date que le format de l heure murale ne lit pas', function (): void {
    expect(InstantAvecSonDecalage::lire('2026-01-01', 60)->toDateString())->toBe('2026-01-01');
});

it('refuse un instant qui n est ni une date ni une chaine', function (): void {
    expect(fn (): \Illuminate\Support\Carbon => InstantAvecSonDecalage::lire([], 60))
        ->toThrow(InvalidArgumentException::class, 'Un instant se lit d’une date ou d’une chaîne, pas de array.');
});
