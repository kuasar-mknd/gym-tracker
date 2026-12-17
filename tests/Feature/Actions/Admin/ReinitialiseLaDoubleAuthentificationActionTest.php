<?php

declare(strict_types=1);

use App\Actions\Admin\ReinitialiseLaDoubleAuthentificationAction;
use App\Models\Admin;
use Illuminate\Support\Facades\Log;

/*
 * Ce que l'action rend et ce qu'elle journalise : « en avait une » vaut pour
 * un secret OU des codes de récupération, et seule une vraie réinitialisation
 * laisse une trace, avec l'administrateur concerné.
 */

it('rend vrai, journalise l administrateur et efface le secret comme les codes', function (): void {
    Log::spy();
    $administrateur = Admin::factory()->avecCodesDeRecuperation(['code-un', 'code-deux'])->create();

    $enAvait = new ReinitialiseLaDoubleAuthentificationAction()->execute($administrateur);

    expect($enAvait)->toBeTrue()
        ->and($administrateur->fresh()?->aLaDoubleAuthentification())->toBeFalse()
        ->and(filled($administrateur->fresh()?->getAppAuthenticationRecoveryCodes()))->toBeFalse();
    Log::shouldHaveReceived('notice')
        ->once()
        ->with('Double authentification d\'un administrateur réinitialisée.', ['admin_id' => $administrateur->id]);
});

it('rend vrai pour un secret sans code de récupération', function (): void {
    $administrateur = Admin::factory()->create();
    $administrateur->forceFill(['app_authentication_recovery_codes' => null])->save();

    expect(new ReinitialiseLaDoubleAuthentificationAction()->execute($administrateur))->toBeTrue();
});

it('rend vrai pour des codes de récupération sans secret', function (): void {
    $administrateur = Admin::factory()->sansDoubleAuthentification()->avecCodesDeRecuperation(['code-un'])->create();
    $administrateur->forceFill(['app_authentication_secret' => null])->save();

    expect(new ReinitialiseLaDoubleAuthentificationAction()->execute($administrateur))->toBeTrue();
});

it('rend faux et ne journalise rien quand il n y avait rien à effacer', function (): void {
    Log::spy();
    $administrateur = Admin::factory()->sansDoubleAuthentification()->create();
    $administrateur->forceFill(['app_authentication_recovery_codes' => null])->save();

    $enAvait = new ReinitialiseLaDoubleAuthentificationAction()->execute($administrateur);

    expect($enAvait)->toBeFalse();
    Log::shouldNotHaveReceived('notice');
});
