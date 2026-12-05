<?php

declare(strict_types=1);

use App\Providers\TelescopeServiceProvider;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rules\Password;
use Laravel\Telescope\IncomingEntry;
use Laravel\Telescope\Telescope;
use Spatie\Backup\Events\DumpingDatabase;
use Spatie\DbDumper\Databases\MySql;
use Spatie\DbDumper\Databases\Sqlite;
use Spatie\DbDumper\DbDumper;

afterEach(function (): void {
    config()->set('app.env', 'testing');
});

it('exige majuscules et minuscules aux mots de passe en production, pas ailleurs', function (): void {
    Http::fake(['api.pwnedpasswords.com/*' => Http::response('')]);
    $verdict = fn (): bool => Validator::make(['mot' => 'toutenminuscules42'], ['mot' => Password::default()])->passes();

    $horsProduction = $verdict();
    config()->set('app.env', 'production');

    expect($horsProduction)->toBeTrue()
        ->and($verdict())->toBeFalse();
});

it('laisse tel quel le dump d une base qui n est pas MySQL', function (): void {
    $propriete = new ReflectionProperty(DbDumper::class, 'extraOptions');
    $options = static fn (DbDumper $dumper): array => (array) $propriete->getValue($dumper);
    $sqlite = Sqlite::create();
    $mysql = MySql::create()->setDbName('gym');

    Event::dispatch(new DumpingDatabase($sqlite));
    Event::dispatch(new DumpingDatabase($mysql));

    expect($options($sqlite))->toBe([])
        ->and($options($mysql))->not->toBe([]);
});

it('garde en local toute entree de Telescope, et hors local seulement celles qui comptent', function (): void {
    $fournisseur = new TelescopeServiceProvider(app());
    $filtre = new ReflectionMethod($fournisseur, 'shouldFilterEntry');
    $entree = IncomingEntry::make(['rien' => 'a signaler']);

    config()->set('app.env', 'local');
    $enLocal = $filtre->invoke($fournisseur, $entree);
    config()->set('app.env', 'production');
    $enProduction = $filtre->invoke($fournisseur, $entree);

    expect($enLocal)->toBeTrue()
        ->and($enProduction)->toBeFalse();
});

it('ne masque rien des requetes en local', function (): void {
    $fournisseur = new TelescopeServiceProvider(app());
    $masquer = new ReflectionMethod($fournisseur, 'hideSensitiveRequestDetails');

    $avant = Telescope::$hiddenRequestParameters;
    config()->set('app.env', 'local');
    $masquer->invoke($fournisseur);

    expect(Telescope::$hiddenRequestParameters)->toBe($avant);
});
