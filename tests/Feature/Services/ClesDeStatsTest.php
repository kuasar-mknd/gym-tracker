<?php

declare(strict_types=1);

use App\Models\User;
use App\Services\Stats\ClesDeStats;
use App\Support\VersionDeCache;

/*
 * La clef des records porte deux versions, celle des séances puis celle des
 * records, chacune précédée de sa lettre. Les lire dans `VersionDeCache` plutôt
 * que de les deviner garde le test exact sans figer des ULID.
 */
it('compose la clef des records de la clef, puis des versions des séances et des records', function (): void {
    $user = User::factory()->create();

    $attendue = 'stats.records_du_test.'.$user->id
        .'.s'.VersionDeCache::lire("stats-version.seances.{$user->id}")
        .'.r'.VersionDeCache::lire("stats-version.records.{$user->id}");

    expect(ClesDeStats::records($user, 'records_du_test'))->toBe($attendue);
});

it('change la clef des records quand les records ou les séances sont invalidés, pas les mesures', function (): void {
    $user = User::factory()->create();
    $avant = ClesDeStats::records($user, 'records_du_test');

    ClesDeStats::invaliderMesures($user);
    expect(ClesDeStats::records($user, 'records_du_test'))->toBe($avant);

    ClesDeStats::invaliderRecordsDuCompte($user->id);
    $apresLesRecords = ClesDeStats::records($user, 'records_du_test');
    expect($apresLesRecords)->not->toBe($avant);

    ClesDeStats::invaliderSeances($user);
    expect(ClesDeStats::records($user, 'records_du_test'))->not->toBe($apresLesRecords);
});
