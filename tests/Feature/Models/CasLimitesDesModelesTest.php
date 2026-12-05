<?php

declare(strict_types=1);

use App\Actions\Auth\DonnerSuiteAUnChangementDAdresse;
use App\Jobs\TraiterUnChangementDAdresse;
use App\Models\ExceptionEnregistree;
use App\Models\Habit;
use App\Models\HabitLog;
use App\Models\TachePlanifiee;
use App\Models\User;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;

it('rend l expression brute d une tache dont le cron ne se traduit pas', function (): void {
    $tache = new TachePlanifiee(['cron_expression' => 'pas un cron']);

    expect($tache->expressionLisible())->toBe('pas un cron');
});

it('ne relit pas l habitude d un journal dont l habitude n a pas change', function (): void {
    $habitude = Habit::factory()->create();
    $journal = HabitLog::factory()->create(['habit_id' => $habitude->id, 'user_id' => $habitude->user_id]);

    $lecturesDHabitudes = 0;
    DB::listen(function (QueryExecuted $requete) use (&$lecturesDHabitudes): void {
        $lecturesDHabitudes += str_contains($requete->sql, 'from `habits`') ? 1 : 0;
    });

    $journal->update(['date' => '2026-03-02']);

    expect($lecturesDHabitudes)->toBe(0)
        ->and($journal->refresh()->user_id)->toBe($habitude->user_id);
});

it('laisse telle quelle une adresse dont le domaine en punycode ne se decode pas, et decode les autres', function (): void {
    $methode = new ReflectionMethod(User::class, 'ceQueLaDemandeRecevrait');

    expect($methode->invoke(null, '"bob"@xn--a.example.org'))->toBe('"bob"@xn--a.example.org')
        ->and($methode->invoke(null, '"bob"@xn--bcher-kva.example'))->toBe('"bob"@bücher.example');
});

it('ne fait rien pour un compte disparu ou dont l adresse est deja celle demandee', function (): void {
    $compte = User::factory()->create(['email' => 'deja@example.org']);
    $suite = app(DonnerSuiteAUnChangementDAdresse::class);

    new TraiterUnChangementDAdresse(0, 'nouvelle@example.org', 'fr')->handle($suite);
    new TraiterUnChangementDAdresse($compte->id, 'deja@example.org', 'fr')->handle($suite);

    expect(RateLimiter::attempts('courriels-du-changement-d-adresse:'.$compte->id))->toBe(0);
});

/**
 * @param  array<mixed>  $valeurs
 * @return array<mixed>|null
 */
function exceptionBornerLeJson(?array $valeurs, int $octets): ?array
{
    $methode = new ReflectionMethod(ExceptionEnregistree::class, 'bornerLeJson');

    /** @var array<mixed>|null $bornees */
    $bornees = $methode->invoke(null, $valeurs, $octets);

    return $bornees;
}

it('range un objet parmi les valeurs comme un tableau', function (): void {
    $bornees = exceptionBornerLeJson(['objet' => (object) ['a' => 1]], 8_192);

    expect($bornees)->toBe(['objet' => ['a' => 1]]);
});

it('remplace ce qui est trop profond par une marque', function (): void {
    $profond = ['fin' => 1];

    foreach (range(1, 20) as $_) {
        $profond = ['dans' => $profond];
    }

    expect(json_encode(exceptionBornerLeJson($profond, 8_192), JSON_UNESCAPED_UNICODE))->toContain('[tronqué]');
});

it('ne garde rien quand meme le plus petit budget ne suffit pas', function (): void {
    expect(exceptionBornerLeJson(array_fill(0, 40, str_repeat('a', 200)), 64))->toBe([]);
});
