<?php

declare(strict_types=1);

use App\Http\Controllers\Auth\PasswordController;
use App\Models\Set;
use App\Models\User;
use App\Services\Diagnostic\Expurgation\Motifs;
use App\Services\Diagnostic\Expurgation\TexteIllisible;
use App\Services\Diagnostic\Projections\LecturesBornees;
use App\Services\PersonalRecordService;
use App\Support\AppareilConnu;
use App\Support\Csp\Nonce\SigneLesScriptsEnLigneDesPaquets;
use App\Support\FamillesDeLaCharte;
use App\Support\JournalDuDiagnostic;
use App\Support\Journaux\JournalSansAdresse;
use App\Support\LiensDesCourriels;
use Illuminate\Auth\EloquentUserProvider;
use Illuminate\Auth\RequestGuard;
use Illuminate\Contracts\Auth\Guard;
use Illuminate\Http\Request;
use Illuminate\Log\Logger;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Vite;
use Psr\Log\NullLogger;

it('ne nomme aucun magasin durable quand ni le limiteur ni le defaut n en designent un', function (): void {
    config()->set('cache.limiter');
    config()->set('cache.default');
    $noms = new ReflectionMethod(JournalDuDiagnostic::class, 'nomsDesMagasinsDuMagasinDurable');

    expect($noms->invoke(null))->toBe([]);
});

it('range dans Autres un jeton qu aucune famille ne reclame', function (): void {
    $familles = FamillesDeLaCharte::classer(['jeton-que-personne-ne-reclame' => '#123456']);

    expect(array_column($familles, 'titre'))->toContain('Autres')
        ->and(array_column($familles, 'jetons', 'titre')['Autres'])->toBe(['jeton-que-personne-ne-reclame' => '#123456']);
});

it('ne touche pas a un journal qui n est pas un Monolog', function (): void {
    $nul = new NullLogger();
    $journal = new Logger($nul);

    (new JournalSansAdresse())($journal);

    expect($journal->getLogger())->toBe($nul);
});

it('refuse de bâtir le lien d un courriel pour un destinataire qui n est pas un compte', function (): void {
    expect(fn (): string => LiensDesCourriels::lienDeReinitialisation(new stdClass(), 'jeton'))->toThrow(LogicException::class)
        ->and(fn (): string => LiensDesCourriels::lienDeVerification(new stdClass()))->toThrow(LogicException::class);
});

it('refuse de poser l appareil connu quand la garde des comptes ne tient pas sa connexion en session', function (): void {
    Auth::extend('sans-session', fn (): Guard => new RequestGuard(fn (): null => null, Request::create('/x'), new EloquentUserProvider(app('hash'), User::class)));
    config()->set('auth.guards.web.driver', 'sans-session');
    Auth::forgetGuards();
    $compte = User::factory()->create();
    $garde = new ReflectionMethod(PasswordController::class, 'gardeDesComptes');

    expect(function () use ($compte): void {
        AppareilConnu::poser($compte);
    })->toThrow(LogicException::class)
        ->and(fn (): mixed => $garde->invoke(null))->toThrow(LogicException::class);
});

it('rend la requete telle quelle quand aucune colonne n est nommee', function (): void {
    $requete = DB::table('users');

    expect(LecturesBornees::requete($requete, []))->toBe($requete);
});

it('refuse un texte que le moteur d expressions ne sait pas lire', function (): void {
    $limite = ini_get('pcre.backtrack_limit');
    ini_set('pcre.backtrack_limit', '10');

    try {
        expect(fn (): ?array => Motifs::trouver('/(a+)+$/', str_repeat('a', 200).'b'))->toThrow(TexteIllisible::class)
            ->and(fn (): array => Motifs::toutes('/(a+)+$/', str_repeat('a', 200).'b'))->toThrow(TexteIllisible::class);
    } finally {
        ini_set('pcre.backtrack_limit', (string) $limite);
    }
});

it('ne retient rien d une serie dont les records detenus ne sont pas poses', function (): void {
    expect(app(PersonalRecordService::class)->typesRetenus(new Set()))->toBeNull();
});

it('laisse un fragment dont la balise n est jamais fermee tel qu il est ecrit', function (): void {
    Vite::useCspNonce('nonce-de-test');

    $rendu = SigneLesScriptsEnLigneDesPaquets::signeLesBalisesDe('<p>avant</p><script defer');

    expect($rendu)->toContain('<script')->and($rendu)->not->toContain('nonce=');
});
