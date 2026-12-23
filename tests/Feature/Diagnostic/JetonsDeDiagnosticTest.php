<?php

declare(strict_types=1);

use App\Actions\Diagnostic\CreationDeJetonRefusee;
use App\Actions\Diagnostic\CreeUnJetonDeDiagnosticAction;
use App\Actions\Diagnostic\RevoqueLesJetonsDeDiagnosticAction;
use App\Enums\PorteeDeDiagnostic;
use App\Enums\RaisonDeRevocationDuJeton;
use App\Models\Admin;
use App\Models\JetonDeDiagnostic;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use PragmaRX\Google2FA\Google2FA;
use Spatie\Permission\Models\Role;
use Tests\Support\FilamentAdminPanel;

/**
 * Les jetons de l'accès de diagnostic (#2032), sans route : le stockage, la
 * création et ses refus, la révocation, la purge. Aucun jeton n'est écrit en
 * clair ici : ils se composent à l'exécution (`AucunJetonDeDiagnosticNEstSuiviTest`).
 */
beforeEach(function (): void {
    config()->set('app.diagnostic_enabled', true);
    config()->set('health.notifications.mail.to', 'alertes@example.org');
    Cache::flush();
    RateLimiter::clear('diagnostic:creation:1');
});

/**
 * Un super administrateur, avec la capacité et la double authentification.
 *
 * @return array{0: Admin, 1: string} l'administrateur et son secret TOTP
 */
function jetonsDeDiagnosticSuperAdministrateur(bool $avecLaDoubleAuthentification = true): array
{
    $admin = FilamentAdminPanel::admin(['view-diagnostic'], avecLaDoubleAuthentification: false);
    $admin->assignRole(Role::findOrCreate(Admin::roleDuSuperAdministrateur(), 'admin'));
    $secret = new Google2FA()->generateSecretKey();

    if ($avecLaDoubleAuthentification) {
        $admin->forceFill(['app_authentication_secret' => $secret])->save();
    }

    test()->actingAs($admin, 'admin');

    return [$admin->refresh(), $secret];
}

function jetonsDeDiagnosticEstActif(JetonDeDiagnostic $jeton): bool
{
    return JetonDeDiagnostic::query()->actifs(now())->whereKey($jeton->id)->exists();
}

/**
 * @param  list<PorteeDeDiagnostic>  $portees
 * @return array{jeton: JetonDeDiagnostic, en_clair: string}
 */
function jetonsDeDiagnosticCreer(Admin $admin, string $secretTotp, array $portees = [PorteeDeDiagnostic::Sante], int $jours = 7, ?string $code = null): array
{
    return resolve(CreeUnJetonDeDiagnosticAction::class)->execute(
        $admin,
        'Agent de maintenance',
        $portees,
        $jours,
        $code ?? new Google2FA()->getCurrentOtp($secretTotp),
    );
}

it('compose un jeton que le masque de l’expurgation reconnaît', function (): void {
    $jeton = JetonDeDiagnostic::composer(str_repeat('a1', 6), str_repeat('Zq9', 16));

    expect(preg_match(App\Services\Diagnostic\Expurgation\MasqueLesSecrets::MOTIF_DU_JETON, $jeton))->toBe(1)
        ->and(strlen($jeton))->toBe(strlen(JetonDeDiagnostic::PREFIXE) + 12 + 1 + 48);
});

it('ne garde que l’empreinte du secret', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    ['jeton' => $jeton, 'en_clair' => $enClair] = jetonsDeDiagnosticCreer($admin, $secretTotp);
    $secret = substr($enClair, -JetonDeDiagnostic::LONGUEUR_DU_SECRET);

    $ligne = (string) json_encode(DB::table('jetons_de_diagnostic')->where('id', $jeton->id)->first());

    expect($ligne)->not->toContain($secret)
        ->and($ligne)->toContain(JetonDeDiagnostic::empreinteDe($secret))
        ->and($jeton->toArray())->not->toHaveKey('empreinte');
});

it('crée un jeton de sept jours, sur les portées demandées, au nom du créateur', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    ['jeton' => $jeton] = jetonsDeDiagnosticCreer($admin, $secretTotp, [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::Exceptions]);

    expect($jeton->cree_par_admin_id)->toBe($admin->id)
        ->and($jeton->portees)->toBe(['sante', 'exceptions'])
        ->and((int) round(now()->diffInDays($jeton->expire_le, true)))->toBe(7)
        ->and(jetonsDeDiagnosticEstActif($jeton))->toBeTrue();
});

/**
 * @param  array<string, mixed>  $reglages
 * @param  list<PorteeDeDiagnostic>  $portees
 */
it('refuse la création côté serveur, un motif par cause', function (array $reglages, array $portees, int $jours, ?string $code, string $motif): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    config()->set($reglages);

    try {
        jetonsDeDiagnosticCreer($admin, $secretTotp, array_values(array_filter($portees, static fn (mixed $portee): bool => $portee instanceof PorteeDeDiagnostic)), $jours, $code);
        $obtenu = null;
    } catch (CreationDeJetonRefusee $refus) {
        $obtenu = $refus->motif;
    }

    expect($obtenu)->toBe($motif)
        ->and(JetonDeDiagnostic::query()->count())->toBe(0);
})->with([
    'interrupteur coupé' => [['app.diagnostic_enabled' => false], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::INTERRUPTEUR_COUPE],
    'interrupteur « 1 » lu comme texte' => [['app.diagnostic_enabled' => '1'], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::INTERRUPTEUR_COUPE],
    'adresse des alertes vide' => [['health.notifications.mail.to' => ''], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::ADRESSE_DES_ALERTES_VIDE],
    'adresse des alertes absente' => [['health.notifications.mail.to' => null], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::ADRESSE_DES_ALERTES_VIDE],
    'adresse des alertes en blancs' => [['health.notifications.mail.to' => '  '], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::ADRESSE_DES_ALERTES_VIDE],
    'liste d’adresses vides' => [['health.notifications.mail.to' => ['', ' ']], [PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::ADRESSE_DES_ALERTES_VIDE],
    'code faux' => [[], [PorteeDeDiagnostic::Sante], 7, '000000', CreationDeJetonRefusee::CODE_REFUSE],
    'durée hors liste' => [[], [PorteeDeDiagnostic::Sante], 8, null, CreationDeJetonRefusee::DUREE_INVALIDE],
    'texte brut au-delà d’un jour' => [[], [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::TexteBrut], 7, null, CreationDeJetonRefusee::DUREE_INVALIDE],
    'texte brut à 30 jours' => [[], [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::TexteBrut], 30, null, CreationDeJetonRefusee::DUREE_INVALIDE],
    'texte brut à 90 jours' => [[], [PorteeDeDiagnostic::TexteBrut], 90, null, CreationDeJetonRefusee::DUREE_INVALIDE],
    'durée au-delà de 90 jours' => [[], [PorteeDeDiagnostic::Sante], 91, null, CreationDeJetonRefusee::DUREE_INVALIDE],
    'aucune portée' => [[], [], 7, null, CreationDeJetonRefusee::PORTEES_INVALIDES],
    'portée en double' => [[], [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::Sante], 7, null, CreationDeJetonRefusee::PORTEES_INVALIDES],
]);

it('crée un jeton de 90 jours sans texte brut', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    ['jeton' => $long] = jetonsDeDiagnosticCreer($admin, $secretTotp, [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::NavigationsLentes], 90);

    expect((int) round(now()->diffInDays($long->expire_le, true)))->toBe(90)
        ->and(JetonDeDiagnostic::DUREES)->toBe([1, 7, 30, 90]);
});

it('crée un jeton de texte brut d’un jour', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    ['jeton' => $court] = jetonsDeDiagnosticCreer($admin, $secretTotp, [PorteeDeDiagnostic::Sante, PorteeDeDiagnostic::TexteBrut], 1);

    expect((int) round(now()->diffInDays($court->expire_le, true)))->toBe(1);
});

it('refuse sans double authentification, et à qui n’est pas super administrateur', function (): void {
    [$sansDouble] = jetonsDeDiagnosticSuperAdministrateur(avecLaDoubleAuthentification: false);

    expect(fn (): array => jetonsDeDiagnosticCreer($sansDouble, 'AAAA', code: '123456'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::DOUBLE_AUTHENTIFICATION_ABSENTE));

    $simple = FilamentAdminPanel::admin(['view-diagnostic']);

    expect(fn (): array => jetonsDeDiagnosticCreer($simple, 'AAAA', code: '123456'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::CAPACITE_ABSENTE));
});

it('refuse un code déjà accepté', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    $code = new Google2FA()->getCurrentOtp($secretTotp);

    jetonsDeDiagnosticCreer($admin, $secretTotp, code: $code);

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: $code))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::CODE_REFUSE));
});

it('coupe après cinq essais de code dans la minute', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    RateLimiter::clear('diagnostic:creation:'.$admin->id);

    foreach (range(1, CreeUnJetonDeDiagnosticAction::ESSAIS_PAR_MINUTE) as $essai) {
        expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: '000000'))
            ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::CODE_REFUSE));
    }

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: '000000'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::TROP_D_ESSAIS));
});

it('ne consomme pas le code quand deux jetons sont déjà actifs', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    JetonDeDiagnostic::factory()->count(2)->create();
    $code = new Google2FA()->getCurrentOtp($secretTotp);

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: $code))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::JETONS_ACTIFS_AU_MAXIMUM))
        ->and(RateLimiter::attempts('diagnostic:creation:'.$admin->id))->toBe(0);

    JetonDeDiagnostic::query()->update(['revoque_le' => now()]);

    expect(jetonsDeDiagnosticCreer($admin, $secretTotp, code: $code)['jeton'])->toBeInstanceOf(JetonDeDiagnostic::class);
});

it('refuse un troisième jeton actif', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    JetonDeDiagnostic::factory()->count(2)->create();

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::JETONS_ACTIFS_AU_MAXIMUM));
});

it('crée un jeton quand les deux autres sont expirés ou révoqués', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    JetonDeDiagnostic::factory()->expire()->create();
    JetonDeDiagnostic::factory()->revoque()->create();

    expect(jetonsDeDiagnosticCreer($admin, $secretTotp)['jeton']->exists)->toBeTrue();
});

it('révoque une seule fois : la première raison reste', function (): void {
    $jeton = JetonDeDiagnostic::factory()->create();

    expect($jeton->revoquer(RaisonDeRevocationDuJeton::Manuelle, null, now()))->toBeTrue()
        ->and($jeton->revoquer(RaisonDeRevocationDuJeton::Interrupteur, null, now()))->toBeFalse()
        ->and($jeton->refresh()->raison_de_revocation)->toBe('manuelle')
        ->and(jetonsDeDiagnosticEstActif($jeton))->toBeFalse();
});

it('révoque par identifiant, par créateur ou tout, sans toucher les jetons terminés', function (): void {
    $admin = Admin::factory()->create();
    $a = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();
    $b = JetonDeDiagnostic::factory()->create();
    $revocation = resolve(RevoqueLesJetonsDeDiagnosticAction::class);

    expect($revocation->execute(RaisonDeRevocationDuJeton::Manuelle, null, $a->identifiant))->toHaveCount(1)
        ->and(jetonsDeDiagnosticEstActif($b))->toBeTrue()
        ->and($revocation->execute(RaisonDeRevocationDuJeton::Manuelle))->toHaveCount(1)
        ->and($revocation->execute(RaisonDeRevocationDuJeton::Manuelle))->toBe([]);
});

it('révoque les jetons d’un administrateur quand il change de mot de passe', function (): void {
    $admin = Admin::factory()->create();
    $sien = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();
    $autre = JetonDeDiagnostic::factory()->create();

    $admin->update(['name' => 'Autre nom']);

    expect($sien->refresh()->revoque_le)->toBeNull();

    $admin->update(['password' => Hash::make('un-autre-mot-de-passe-solide')]);

    expect($sien->refresh()->raison_de_revocation)->toBe('mot-de-passe-change')
        ->and($autre->refresh()->revoque_le)->toBeNull();
});

it('révoque les jetons d’un administrateur dont la double authentification est retirée', function (): void {
    $admin = Admin::factory()->create();
    $admin->forceFill(['app_authentication_secret' => 'SECRETDETEST'])->save();
    $jeton = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();

    $admin->forceFill(['app_authentication_secret' => null])->save();

    expect($jeton->refresh()->raison_de_revocation)->toBe('double-authentification-retiree');
});

it('révoque les jetons d’un administrateur dont la double authentification est remplacée, sans passer par le vide', function (): void {
    $admin = Admin::factory()->create();
    $admin->forceFill(['app_authentication_secret' => 'SECRETDETEST'])->save();
    $sien = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();
    $autre = JetonDeDiagnostic::factory()->create();

    $admin->forceFill(['app_authentication_secret' => 'AUTRESECRETDETEST'])->save();

    expect($sien->refresh()->raison_de_revocation)->toBe('double-authentification-changee')
        ->and($autre->refresh()->revoque_le)->toBeNull();
});

it('ne révoque rien quand la double authentification s’active ou se réenregistre à l’identique', function (): void {
    $admin = Admin::factory()->sansDoubleAuthentification()->create();
    $jeton = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();

    $admin->forceFill(['app_authentication_secret' => 'SECRETDETEST'])->save();
    $admin->forceFill(['app_authentication_secret' => 'SECRETDETEST'])->save();

    expect($jeton->refresh()->revoque_le)->toBeNull();
});

it('révoque à la suppression de l’administrateur et garde la ligne du jeton', function (): void {
    $admin = Admin::factory()->create();
    $jeton = JetonDeDiagnostic::factory()->for($admin, 'createur')->create();

    $admin->delete();

    $relu = $jeton->refresh();

    expect($relu)->not->toBeNull()
        ->and($relu->raison_de_revocation)->toBe('administrateur-supprime')
        ->and($relu->cree_par_admin_id)->toBeNull();
});

it('purge un jeton 90 jours après sa fin, expiré ou révoqué, et pas avant', function (): void {
    $recent = JetonDeDiagnostic::factory()->expire()->create();
    $ancienExpire = JetonDeDiagnostic::factory()->create(['expire_le' => now()->subDays(91)]);
    $ancienRevoque = JetonDeDiagnostic::factory()->create(['revoque_le' => now()->subDays(91)]);
    $actif = JetonDeDiagnostic::factory()->create();

    Artisan::call('model:prune', ['--model' => [JetonDeDiagnostic::class]]);

    expect(JetonDeDiagnostic::query()->whereKey([$ancienExpire->id, $ancienRevoque->id])->count())->toBe(0)
        ->and(JetonDeDiagnostic::query()->whereKey([$recent->id, $actif->id])->count())->toBe(2);
});

it('révoque en console : tous, par identifiant, et rien sans désignation', function (): void {
    $a = JetonDeDiagnostic::factory()->create();
    $b = JetonDeDiagnostic::factory()->create();

    $this->artisan('diagnostic:revoquer')->assertExitCode(2);
    $this->artisan('diagnostic:revoquer', ['--tous' => true, '--identifiant' => $a->identifiant])->assertExitCode(2);
    $this->artisan('diagnostic:revoquer', ['--si-coupe' => true, '--identifiant' => $a->identifiant])->assertExitCode(2);
    $this->artisan('diagnostic:revoquer', ['--si-coupe' => true, '--tous' => true])->assertExitCode(2);

    expect(jetonsDeDiagnosticEstActif($a))->toBeTrue()
        ->and(jetonsDeDiagnosticEstActif($b))->toBeTrue();

    $this->artisan('diagnostic:revoquer', ['--identifiant' => $a->identifiant])->assertSuccessful();

    expect(jetonsDeDiagnosticEstActif($a))->toBeFalse()
        ->and(jetonsDeDiagnosticEstActif($b))->toBeTrue();

    $this->artisan('diagnostic:revoquer', ['--tous' => true])->assertSuccessful();

    expect($b->refresh()->raison_de_revocation)->toBe('manuelle');
});

it('ne révoque au démarrage que si l’interrupteur est coupé, avec la raison « interrupteur »', function (): void {
    $jeton = JetonDeDiagnostic::factory()->create();

    $this->artisan('diagnostic:revoquer', ['--si-coupe' => true])->assertSuccessful();

    expect($jeton->refresh()->revoque_le)->toBeNull();

    config()->set('app.diagnostic_enabled', false);
    $this->artisan('diagnostic:revoquer', ['--si-coupe' => true])->assertSuccessful();

    expect($jeton->refresh()->raison_de_revocation)->toBe('interrupteur');
});

it('lit l’interrupteur strictement dans l’environnement', function (?string $valeur, bool $attendu): void {
    $envAvant = $_ENV['DIAGNOSTIC_ENABLED'] ?? null;
    $serveurAvant = $_SERVER['DIAGNOSTIC_ENABLED'] ?? null;

    if ($valeur === null) {
        unset($_ENV['DIAGNOSTIC_ENABLED'], $_SERVER['DIAGNOSTIC_ENABLED']);
    } else {
        $_ENV['DIAGNOSTIC_ENABLED'] = $_SERVER['DIAGNOSTIC_ENABLED'] = $valeur;
    }

    $reglages = require config_path('app.php');

    unset($_ENV['DIAGNOSTIC_ENABLED'], $_SERVER['DIAGNOSTIC_ENABLED']);

    if ($envAvant !== null) {
        $_ENV['DIAGNOSTIC_ENABLED'] = $envAvant;
    }

    if ($serveurAvant !== null) {
        $_SERVER['DIAGNOSTIC_ENABLED'] = $serveurAvant;
    }

    expect(is_array($reglages) ? ($reglages['diagnostic_enabled'] ?? null) : null)->toBe($attendu);
})->with([
    'vrai' => ['true', true],
    '« 1 » n’est pas vrai' => ['1', false],
    'faux' => ['false', false],
    'absent' => [null, false],
]);

it('tient le verrou de création le temps d’une création, puis le rend', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    jetonsDeDiagnosticCreer($admin, $secretTotp);

    $verrou = Cache::lock('diagnostic:creation', CreeUnJetonDeDiagnosticAction::VIE_DU_VERROU);

    expect($verrou->get())->toBeTrue();

    $verrou->release();
});

it('purge les jetons de diagnostic par la tâche planifiée', function (): void {
    $planifiees = collect(app(Illuminate\Console\Scheduling\Schedule::class)->events())
        ->filter(fn ($evenement): bool => str_contains((string) $evenement->command, 'model:prune') && str_contains((string) $evenement->command, 'JetonDeDiagnostic'));

    expect($planifiees)->toHaveCount(1);
});

it('refuse un secret de double authentification vide', function (): void {
    [$admin] = jetonsDeDiagnosticSuperAdministrateur(avecLaDoubleAuthentification: false);
    $admin->forceFill(['app_authentication_secret' => ''])->save();

    expect(fn (): array => jetonsDeDiagnosticCreer($admin->refresh(), '', code: '123456'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::DOUBLE_AUTHENTIFICATION_ABSENTE));
});

it('écrit le message du refus en entier', function (): void {
    expect(new CreationDeJetonRefusee(CreationDeJetonRefusee::CODE_REFUSE)->getMessage())
        ->toBe('Création du jeton de diagnostic refusée : code-refuse');
});

it('relit le plafond de jetons actifs sous le verrou', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    $dejaPose = false;

    DB::listen(function ($requete) use (&$dejaPose): void {
        if ($dejaPose || ! str_contains($requete->sql, 'jetons_de_diagnostic') || ! str_contains($requete->sql, 'count(*)')) {
            return;
        }

        $dejaPose = true;
        JetonDeDiagnostic::factory()->count(2)->create();
    });

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::JETONS_ACTIFS_AU_MAXIMUM))
        ->and(JetonDeDiagnostic::query()->count())->toBe(2);
});

it('crée un jeton quand un seul autre est actif sous le verrou', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    JetonDeDiagnostic::factory()->create();

    expect(jetonsDeDiagnosticCreer($admin, $secretTotp)['jeton']->exists)->toBeTrue()
        ->and(JetonDeDiagnostic::query()->count())->toBe(2);
});

it('range le nom rogné à quatre-vingts caractères, sans points de suspension', function (string $saisi, string $attendu): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    $jeton = resolve(CreeUnJetonDeDiagnosticAction::class)
        ->execute($admin, $saisi, [PorteeDeDiagnostic::Sante], 7, new Google2FA()->getCurrentOtp($secretTotp))['jeton'];

    expect(DB::table('jetons_de_diagnostic')->where('id', $jeton->id)->value('nom'))->toBe($attendu);
})->with([
    'blancs retirés' => [' '.str_repeat('a', 80).' ', str_repeat('a', 80)],
    'au-delà de quatre-vingts' => [str_repeat('a', 100), str_repeat('a', 80)],
    'quatre-vingts exactement' => [str_repeat('b', 80), str_repeat('b', 80)],
]);

it('compte les essais de code sous la clé de l’administrateur, pour une minute', function (): void {
    Carbon\Carbon::setTestNow('2026-11-13 10:00:00');
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    $cle = 'diagnostic:creation:'.$admin->id;
    RateLimiter::clear($cle);

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: '000000'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::CODE_REFUSE))
        ->and(RateLimiter::attempts($cle))->toBe(1)
        ->and(RateLimiter::availableIn($cle))->toBe(60);

    Carbon\Carbon::setTestNow();
});

it('retire les caractères de contrôle du nom du jeton, pour qu’il ne forge pas une ligne du journal d’audit', function (string $nom, string $attendu): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    $jeton = resolve(CreeUnJetonDeDiagnosticAction::class)->execute(
        $admin,
        $nom,
        [PorteeDeDiagnostic::Sante],
        7,
        new Google2FA()->getCurrentOtp($secretTotp),
    )['jeton'];

    expect($jeton->nom)->toBe($attendu)
        ->and($jeton->refresh()->nom)->toBe($attendu);
})->with([
    'un saut de ligne' => ["agent\n[2026-11-19 10:00:00] diagnostic.appel", 'agent[2026-11-19 10:00:00] diagnostic.appel'],
    'un retour chariot et une tabulation' => ["a\r\tb", 'ab'],
    'U+2028, U+2029 et U+0085' => ["a\u{2028}b\u{2029}c\u{85}d", 'abcd'],
    'un octet nul et une séquence ANSI' => ["a\0b\e[31mc", 'ab[31mc'],
    'un nom ordinaire' => ['Agent de maintenance', 'Agent de maintenance'],
]);

it('compte l’essai avant de le juger : un refus pour trop d’essais compte aussi, sans fenêtre entre la lecture et le compte', function (): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();
    $cle = 'diagnostic:creation:'.$admin->id;
    RateLimiter::clear($cle);

    foreach (range(1, CreeUnJetonDeDiagnosticAction::ESSAIS_PAR_MINUTE) as $essai) {
        RateLimiter::increment($cle, 60);
    }

    expect(fn (): array => jetonsDeDiagnosticCreer($admin, $secretTotp, code: '000000'))
        ->toThrow(new CreationDeJetonRefusee(CreationDeJetonRefusee::TROP_D_ESSAIS))
        ->and(RateLimiter::attempts($cle))->toBe(CreeUnJetonDeDiagnosticAction::ESSAIS_PAR_MINUTE + 1);
});

/**
 * Une écriture en masse sur la table des administrateurs, qui n'émet aucun
 * évènement de modèle : les jetons de leur créateur resteraient actifs.
 */
function jetonsDeDiagnosticEcritureEnMasseSurLesAdministrateurs(string $source): bool
{
    return preg_match('/(?:Admin::(?:query\(\)|where\w*\()|DB::table\([\'"]admins[\'"]\))[^;]*->(?:update|upsert|updateOrInsert|increment|decrement)\(/s', $source) === 1;
}

it('reconnaît une écriture en masse sur les administrateurs', function (string $source): void {
    expect(jetonsDeDiagnosticEcritureEnMasseSurLesAdministrateurs($source))->toBeTrue();
})->with([
    'constructeur de modèle' => ["Admin::query()->update(['password' => \$hash]);"],
    'clause et mise à jour' => ["Admin::query()->whereKey(1)->update(['app_authentication_secret' => null]);"],
    'table brute' => ["DB::table('admins')->where('id', 1)->update(['password' => \$hash]);"],
]);

it('n’écrit aucun mot de passe ni secret d’administrateur par une mise à jour en masse', function (): void {
    $fichiers = [];

    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(app_path(), FilesystemIterator::SKIP_DOTS)) as $fichier) {
        if ($fichier instanceof SplFileInfo && $fichier->getExtension() === 'php' && jetonsDeDiagnosticEcritureEnMasseSurLesAdministrateurs((string) file_get_contents($fichier->getPathname()))) {
            $fichiers[] = $fichier->getPathname();
        }
    }

    expect($fichiers)->toBe([]);
});

it('refuse un nom qui est vide une fois nettoyé, sans consommer le code', function (string $nom): void {
    [$admin, $secretTotp] = jetonsDeDiagnosticSuperAdministrateur();

    try {
        resolve(CreeUnJetonDeDiagnosticAction::class)->execute($admin, $nom, [PorteeDeDiagnostic::Sante], 7, new Google2FA()->getCurrentOtp($secretTotp));
        $motif = null;
    } catch (CreationDeJetonRefusee $refus) {
        $motif = $refus->motif;
    }

    expect($motif)->toBe(CreationDeJetonRefusee::NOM_INVALIDE)
        ->and(JetonDeDiagnostic::query()->count())->toBe(0);
})->with([
    'seulement U+2028 et U+2029' => ["\u{2028}\u{2029}"],
    'seulement des contrôles' => ["\n\t\r"],
    'un texte qui n’est pas de l’UTF-8' => ["\xFF\xFE"],
]);
