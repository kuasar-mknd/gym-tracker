<?php

declare(strict_types=1);

use App\Models\Admin;
use App\Models\SupplementLog;
use App\Models\User;
use App\Models\WarmupPreference;
use App\Models\WilksScore;
use App\Policies\HabitLogPolicy;
use App\Policies\NotificationPreferencePolicy;
use App\Policies\PersonalRecordPolicy;
use App\Policies\SetPolicy;
use App\Policies\SupplementLogPolicy;
use App\Policies\WarmupPreferencePolicy;
use App\Policies\WilksScorePolicy;
use App\Policies\WorkoutTemplateLinePolicy;
use App\Policies\WorkoutTemplateSetPolicy;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

/**
 * @param  list<string>  $permissions
 */
function administrateurAvecPermissionsDePrise(array $permissions): Admin
{
    $admin = Admin::factory()->create();

    foreach ($permissions as $permission) {
        Permission::findOrCreate($permission, 'admin');
    }

    $admin->givePermissionTo($permissions);
    app(PermissionRegistrar::class)->forgetCachedPermissions();

    return $admin;
}

it('accorde la liste d un modele que la requete borne deja au compte', function (): void {
    expect(new HabitLogPolicy()->viewAny())->toBeTrue()
        ->and(new NotificationPreferencePolicy()->viewAny())->toBeTrue()
        ->and(new PersonalRecordPolicy()->viewAny())->toBeTrue()
        ->and(new SetPolicy()->viewAny())->toBeTrue()
        ->and(new WorkoutTemplateLinePolicy()->viewAny())->toBeTrue()
        ->and(new WorkoutTemplateSetPolicy()->viewAny())->toBeTrue();
});

it('accorde la creation d un record ou d une preference, que la requete borne au compte', function (): void {
    expect(new PersonalRecordPolicy()->create())->toBeTrue()
        ->and(new NotificationPreferencePolicy()->create())->toBeTrue();
});

it('ne laisse detruire definitivement une preference ou un score qu a son proprietaire', function (): void {
    $proprietaire = User::factory()->create();
    $autre = User::factory()->create();
    $preference = WarmupPreference::factory()->create(['user_id' => $proprietaire->id]);
    $score = WilksScore::factory()->create(['user_id' => $proprietaire->id]);

    expect(new WarmupPreferencePolicy()->forceDelete($proprietaire, $preference))->toBeTrue()
        ->and(new WarmupPreferencePolicy()->forceDelete($autre, $preference))->toBeFalse()
        ->and(new WilksScorePolicy()->forceDelete($proprietaire, $score))->toBeTrue()
        ->and(new WilksScorePolicy()->forceDelete($autre, $score))->toBeFalse();
});

it('ne laisse restaurer une préférence ou un score qu à son propriétaire', function (): void {
    $proprietaire = User::factory()->create();
    $autre = User::factory()->create();
    $preference = WarmupPreference::factory()->create(['user_id' => $proprietaire->id]);
    $score = WilksScore::factory()->create(['user_id' => $proprietaire->id]);

    expect(new WarmupPreferencePolicy()->restore($proprietaire, $preference))->toBeTrue()
        ->and(new WarmupPreferencePolicy()->restore($autre, $preference))->toBeFalse()
        ->and(new WilksScorePolicy()->restore($proprietaire, $score))->toBeTrue()
        ->and(new WilksScorePolicy()->restore($autre, $score))->toBeFalse();
});

it('ne laisse restaurer ou détruire une prise que par la permission du panneau', function (): void {
    $prise = SupplementLog::factory()->create();
    $policy = new SupplementLogPolicy();

    expect($policy->restore(administrateurAvecPermissionsDePrise(['Restore:SupplementLog']), $prise))->toBeTrue()
        ->and($policy->restore(administrateurAvecPermissionsDePrise([]), $prise))->toBeFalse()
        ->and($policy->forceDelete(administrateurAvecPermissionsDePrise(['ForceDelete:SupplementLog']), $prise))->toBeTrue()
        ->and($policy->forceDelete(administrateurAvecPermissionsDePrise([]), $prise))->toBeFalse();
});
