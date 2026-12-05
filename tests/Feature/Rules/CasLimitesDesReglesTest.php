<?php

declare(strict_types=1);

use App\Models\User;
use App\Models\Workout;
use App\Rules\CibleEnSeancesParSemaine;
use App\Rules\DateQueSaColonneTient;
use App\Rules\FinChoisieDansLaSeance;
use App\Rules\PublicPushEndpoint;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Support\Carbon;
use Illuminate\Translation\PotentiallyTranslatedString;

/**
 * @return list<string>
 */
function reglesCasLimitesRefus(ValidationRule $regle, mixed $valeur): array
{
    $refus = [];

    $regle->validate('champ', $valeur, function (string $message) use (&$refus): PotentiallyTranslatedString {
        $refus[] = $message;

        return new PotentiallyTranslatedString($message, app('translator'));
    });

    return $refus;
}

it('laisse a la regle numeric le soin de refuser une cible qui n est pas un nombre', function (): void {
    expect(reglesCasLimitesRefus(new CibleEnSeancesParSemaine(), 'beaucoup'))->toBe([]);
});

it('laisse a la validation de type le soin de refuser une fin qui n est pas du texte', function (): void {
    $regle = new FinChoisieDansLaSeance(1, 1, fn (): Carbon => Carbon::now());

    expect(reglesCasLimitesRefus($regle, 12))->toBe([]);
});

it('ne compare la fin a aucun debut quand l identifiant de seance n est pas un entier', function (): void {
    $regle = new FinChoisieDansLaSeance('abc', 1, fn (): Carbon => Carbon::parse('2026-03-01 12:00:00'));

    expect(reglesCasLimitesRefus($regle, '2026-03-01 10:00:00'))->toBe([]);
});

it('compare la fin au debut de la seance du compte', function (): void {
    $compte = User::factory()->create();
    $seance = Workout::factory()->create(['user_id' => $compte->id, 'started_at' => '2026-03-01 11:00:00']);
    $regle = new FinChoisieDansLaSeance((string) $seance->id, $compte->id, fn (): Carbon => Carbon::parse('2026-03-01 12:00:00'));

    expect(reglesCasLimitesRefus($regle, '2026-03-01 10:00:00'))->toBe(['La fin de la séance ne peut pas précéder son début.']);
});

it('refuse l adresse d un abonnement push qui n a pas d hote', function (): void {
    expect(PublicPushEndpoint::accepteLHoteDe('/seulement/un/chemin'))->toBeFalse();
});

it('refuse une valeur qui n est ni un nombre ni du texte', function (): void {
    expect(reglesCasLimitesRefus(DateQueSaColonneTient::date(), ['2026-03-01']))->toHaveCount(1);
});

it('refuse un texte que la date ne sait pas lire', function (): void {
    expect(reglesCasLimitesRefus(DateQueSaColonneTient::date(), 'demain'))->toHaveCount(1);
});

it('rend telle quelle une valeur de date qui n ecrit pas son jour en tete', function (): void {
    $regle = DateQueSaColonneTient::date();

    expect(reglesCasLimitesRefus($regle, 'tomorrow'))->toBe([]);
});
