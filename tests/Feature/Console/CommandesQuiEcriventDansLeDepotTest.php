<?php

declare(strict_types=1);

/*
 * `charte:publier` et `icons:sync` écrivent dans des fichiers suivis (la page
 * de la charte, la fonte et son empreinte). Un test qui les lance sous le
 * dépôt réel les réécrirait pendant que les autres éclats de la suite
 * parallèle les lisent : il joue donc les commandes sur un dépôt jetable, que
 * l'application prend pour racine le temps du test.
 */

use App\Console\Commands\PublierLaCharte;
use App\Console\Commands\SyncIconFont;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;

const WOFF2_DE_TEST = 'wOF2-octets-de-test';

/**
 * @return array{dossier: string, original: string}
 */
function depotJetablePourLesCommandes(bool $copierLesFontes): array
{
    $original = base_path();
    $dossier = sys_get_temp_dir().'/depot-jetable-'.bin2hex(random_bytes(6));

    File::ensureDirectoryExists($dossier.'/docs');
    symlink($original.'/tests', $dossier.'/tests');

    if ($copierLesFontes) {
        File::ensureDirectoryExists($dossier.'/resources');
        File::copyDirectory($original.'/resources/fonts', $dossier.'/resources/fonts');
    } else {
        symlink($original.'/resources', $dossier.'/resources');
    }

    app()->setBasePath($dossier);

    return ['dossier' => $dossier, 'original' => $original];
}

beforeEach(function (): void {
    $this->depot = null;
});

afterEach(function (): void {
    /** @var array{dossier: string, original: string}|null $depot */
    $depot = $this->depot;

    if ($depot !== null) {
        app()->setBasePath($depot['original']);
        File::deleteDirectory($depot['dossier']);
    }
});

it('ecrit la page de la charte dans le depot et dit ce qu elle contient', function (): void {
    $depot = $this->depot = depotJetablePourLesCommandes(false);

    $this->artisan('charte:publier')
        ->expectsOutputToContain('docs/charte.html écrit')
        ->assertSuccessful();

    expect(file_get_contents($depot['dossier'].'/'.PublierLaCharte::CHEMIN))->toBe(PublierLaCharte::page());
});

it('refuse de reconstruire la fonte quand la liste d icones est vide', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    file_put_contents(SyncIconFont::listPath(), "# rien\n");
    Http::fake();

    $this->artisan('icons:sync')->expectsOutputToContain('The icon list is empty.')->assertFailed();

    Http::assertNothingSent();
});

it('echoue quand Google Fonts refuse la feuille de style', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    Http::fake(['fonts.googleapis.com/*' => Http::response('', 503)]);

    $this->artisan('icons:sync')->expectsOutputToContain('Google Fonts answered 503.')->assertFailed();
});

it('echoue quand la feuille de style ne nomme aucune source woff2', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    Http::fake(['fonts.googleapis.com/*' => Http::response('@font-face { src: local(x); }')]);

    $this->artisan('icons:sync')->expectsOutputToContain('No woff2 source')->assertFailed();
});

it('echoue quand le fichier telecharge n est pas du woff2', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    Http::fake([
        'fonts.googleapis.com/*' => Http::response("@font-face { src: url(https://fonts.gstatic.com/l/font?kit=abc) format('woff2'); }"),
        'fonts.gstatic.com/*' => Http::response('<html></html>'),
    ]);

    $this->artisan('icons:sync')->expectsOutputToContain('The downloaded file is not woff2.')->assertFailed();
});

it('ecrit la fonte et l empreinte de la liste quand tout repond', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    Http::fake([
        'fonts.googleapis.com/*' => Http::response("@font-face { src: url(https://fonts.gstatic.com/l/font?kit=abc) format('woff2'); }"),
        'fonts.gstatic.com/*' => Http::response(WOFF2_DE_TEST),
    ]);

    $this->artisan('icons:sync')->expectsOutputToContain('written to')->assertSuccessful();

    expect(file_get_contents(SyncIconFont::fontPath()))->toBe(WOFF2_DE_TEST)
        ->and(file_get_contents(SyncIconFont::checksumPath()))->toBe(SyncIconFont::checksum(SyncIconFont::iconNames())."\n");
});

it('reconnait une fonte construite depuis la liste courante', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);

    $this->artisan('icons:sync --check')->expectsOutputToContain('The font matches the icon list.')->assertSuccessful();
});

it('refuse une fonte dont l empreinte ne correspond plus a la liste', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    file_put_contents(SyncIconFont::checksumPath(), "autre\n");

    $this->artisan('icons:sync --check')->expectsOutputToContain('built from a different icon list')->assertFailed();
});

it('refuse une fonte sans empreinte', function (): void {
    $this->depot = depotJetablePourLesCommandes(true);
    unlink(SyncIconFont::checksumPath());

    $this->artisan('icons:sync --check')->assertFailed();
});
