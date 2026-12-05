<?php

declare(strict_types=1);

use App\Models\NavigationLente;
use App\Models\User;
use Illuminate\Support\Facades\DB;

it('rend le compte d une navigation lente', function (): void {
    $compte = User::factory()->create();
    $identifiant = (int) DB::table('navigations_lentes')->insertGetId([
        'user_id' => $compte->id,
        'type' => 'visite',
        'destination' => 'Stats/Index',
        'origine' => 'Dashboard',
        'duree_ms' => 2_000,
        'fichiers' => 0,
        'premier_passage' => false,
        'seance_en_cours' => false,
        'worker_controle' => false,
        'installee' => false,
        'appareil' => 'Safari · iOS',
        'created_at' => now(),
    ]);

    expect(NavigationLente::query()->findOrFail($identifiant)->user()->first()?->is($compte))->toBeTrue();
});
