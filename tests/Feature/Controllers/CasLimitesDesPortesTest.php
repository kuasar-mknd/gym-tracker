<?php

declare(strict_types=1);

use App\Filament\Resources\ActivityLogs\ActivityLogResource;
use App\Filament\Resources\ErreursNavigateur\ErreurNavigateurResource;
use App\Filament\Resources\TachesPlanifiees\TachePlanifieeResource;
use App\Models\ErreurNavigateur;
use App\Models\Exercise;
use App\Models\User;
use App\Models\Workout;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\URL;

it('repond 404 a un fournisseur de connexion inconnu, a la redirection comme au rappel', function (): void {
    $this->get('/auth/facebook/redirect')->assertNotFound();
    $this->get('/auth/facebook/callback')->assertNotFound();
});

it('renvoie vers le tableau de bord un compte deja verifie qui rouvre son lien', function (): void {
    $compte = User::factory()->create(['email_verified_at' => now()]);
    $lien = URL::temporarySignedRoute('verification.verify', now()->addMinutes(60), [
        'id' => $compte->id,
        'hash' => sha1($compte->getEmailForVerification()),
    ]);

    $this->actingAs($compte)->get($lien)->assertRedirect(route('dashboard', absolute: false).'?verified=1');
});

it('rend la cle de regroupement quand l ecriture d une erreur du navigateur echoue', function (): void {
    $compte = User::factory()->create();
    $donnees = ['type' => 'error', 'message' => 'boum', 'url' => 'https://gym.example/x'];
    $cle = ErreurNavigateur::cleDuRegroupement($compte->id, ErreurNavigateur::empreinteDe('error', 'boum', null, null));

    ErreurNavigateur::creating(static function (): never {
        throw new RuntimeException('base muette');
    });

    $this->withoutExceptionHandling();

    expect(fn () => $this->actingAs($compte)->postJson(route('erreurs-navigateur.store'), $donnees))
        ->toThrow(RuntimeException::class, 'base muette')
        ->and(Cache::has($cle))->toBeFalse();
});

it('ne laisse creer ni journal, ni erreur du navigateur, ni tache depuis leur ressource', function (): void {
    expect(ActivityLogResource::canCreate())->toBeFalse()
        ->and(ErreurNavigateurResource::canCreate())->toBeFalse()
        ->and(TachePlanifieeResource::canCreate())->toBeFalse();
});

it('refuse des la validation une ligne sur la seance d un autre compte, cle de rejeu comprise', function (): void {
    $compte = User::factory()->create();
    $seanceDAutrui = Workout::factory()->create();

    $this->actingAs($compte, 'sanctum')
        ->postJson(route('api.v1.workout-lines.store'), [
            'workout_id' => $seanceDAutrui->id,
            'exercise_id' => Exercise::factory()->create()->id,
        ], ['Idempotency-Key' => 'cle-d-un-autre'])
        ->assertUnprocessable();
});
