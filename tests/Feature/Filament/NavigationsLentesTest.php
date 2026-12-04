<?php

declare(strict_types=1);

use App\Filament\Resources\NavigationsLentes\NavigationLenteResource;
use App\Filament\Resources\NavigationsLentes\Pages\ListNavigationsLentes;
use App\Models\Admin;
use App\Models\NavigationLente;
use App\Models\User;
use App\Support\AppareilDeLAgent;
use Filament\Tables\Columns\TextColumn;
use Illuminate\Console\Scheduling\Schedule;
use Livewire\Livewire;
use Tests\Support\FilamentAdminPanel;

/*
 * Les navigations lentes que les pages rapportent, lues au panneau en
 * lecture seule : accès réservé, liste triée par date, filtres par page, par
 * durée et par premier passage, aucune action sur une ligne, purge à trente
 * jours.
 */

/**
 * Une navigation lente gardée.
 *
 * @param  array<string, mixed>  $attributs
 */
function navigationLenteGardee(array $attributs = []): NavigationLente
{
    $sansDate = $attributs;
    unset($sansDate['created_at']);

    $navigation = NavigationLente::query()->create([
        'user_id' => User::factory()->create()->id,
        'type' => 'visite',
        'destination' => 'Stats/Index',
        'origine' => 'Workouts/Index',
        'duree_ms' => 2660,
        'fichiers' => 2,
        'premier_passage' => true,
        'seance_en_cours' => false,
        'worker_controle' => true,
        'installee' => true,
        'appareil' => 'Safari · iOS',
        ...$sansDate,
    ]);

    if (isset($attributs['created_at'])) {
        $navigation->forceFill(['created_at' => $attributs['created_at']])->save();
    }

    return $navigation;
}

it('se refuse à un administrateur sans la permission, et à un compte de l’application', function (): void {
    $this->actingAs(Admin::factory()->create(), 'admin')
        ->get(NavigationLenteResource::getUrl('index', panel: 'admin'))
        ->assertForbidden();
});

it('s’ouvre à l’administrateur qui a la permission de lecture, et montre les lignes de la plus récente à la plus ancienne', function (): void {
    $ancienne = navigationLenteGardee(['destination' => 'Goals/Index', 'created_at' => now()->subDays(2)]);
    $recente = navigationLenteGardee(['destination' => 'Stats/Index']);

    $this->actingAs(FilamentAdminPanel::admin(['ViewAny:NavigationLente', 'View:NavigationLente']), 'admin');

    Livewire::test(ListNavigationsLentes::class)
        ->assertSuccessful()
        ->assertCanSeeTableRecords([$recente, $ancienne], inOrder: true)
        ->assertTableColumnStateSet('duree_ms', 2660, $recente)
        ->assertTableColumnStateSet('appareil', 'Safari · iOS', $recente);
});

it('filtre par page, par durée et par premier passage', function (): void {
    $lente = navigationLenteGardee(['destination' => 'Stats/Index', 'duree_ms' => 6000, 'premier_passage' => true]);
    $moyenne = navigationLenteGardee(['destination' => 'Goals/Index', 'duree_ms' => 1500, 'premier_passage' => false]);

    $this->actingAs(FilamentAdminPanel::admin(['ViewAny:NavigationLente', 'View:NavigationLente']), 'admin');

    Livewire::test(ListNavigationsLentes::class)
        ->filterTable('destination', 'Goals/Index')
        ->assertCanSeeTableRecords([$moyenne])
        ->assertCanNotSeeTableRecords([$lente])
        ->removeTableFilters();

    Livewire::test(ListNavigationsLentes::class)
        ->filterTable('seuil', 5000)
        ->assertCanSeeTableRecords([$lente])
        ->assertCanNotSeeTableRecords([$moyenne]);

    Livewire::test(ListNavigationsLentes::class)
        ->filterTable('premier_passage', false)
        ->assertCanSeeTableRecords([$moyenne])
        ->assertCanNotSeeTableRecords([$lente]);
});

it('est en lecture seule : ni création, ni action sur une ligne, ni suppression groupée, même avec toutes les permissions', function (): void {
    $this->actingAs(FilamentAdminPanel::admin([
        'ViewAny:NavigationLente', 'View:NavigationLente', 'Create:NavigationLente', 'Update:NavigationLente',
        'Delete:NavigationLente', 'DeleteAny:NavigationLente',
    ]), 'admin');

    /** @var ListNavigationsLentes $page */
    $page = Livewire::test(ListNavigationsLentes::class)->instance();

    expect(NavigationLenteResource::canCreate())->toBeFalse()
        ->and($page->getTable()->getRecordActions())->toBe([])
        ->and($page->getTable()->getToolbarActions())->toBe([])
        ->and(array_keys(NavigationLenteResource::getPages()))->toBe(['index']);
});

it('n’interprète en HTML aucune colonne de texte', function (): void {
    $this->actingAs(FilamentAdminPanel::admin(['ViewAny:NavigationLente', 'View:NavigationLente']), 'admin');

    /** @var ListNavigationsLentes $page */
    $page = Livewire::test(ListNavigationsLentes::class)->instance();

    foreach (['origine', 'destination', 'appareil', 'reseau'] as $nom) {
        $colonne = $page->getTable()->getColumns()[$nom] ?? null;

        expect($colonne instanceof TextColumn && ! $colonne->isHtml())->toBeTrue($nom);
    }
});

it('oublie les navigations de plus de trente jours, par le planificateur', function (): void {
    navigationLenteGardee(['destination' => 'Goals/Index', 'created_at' => now()->subDays(30)->subHour()]);
    navigationLenteGardee(['destination' => 'Habits/Index', 'created_at' => now()->subDays(29)->subHours(12)]);
    navigationLenteGardee(['destination' => 'Stats/Index']);

    $this->artisan('model:prune', ['--model' => [NavigationLente::class]])->assertSuccessful();

    expect(NavigationLente::query()->pluck('destination')->all())->toEqualCanonicalizing(['Habits/Index', 'Stats/Index']);

    $commandes = collect(app(Schedule::class)->events())
        ->map(fn ($evenement): string => (string) $evenement->command)
        ->filter(fn (string $ligne): bool => str_contains($ligne, 'model:prune'))
        ->all();

    expect(implode(' ', $commandes))->toContain('NavigationLente');
});

it('lit la famille du navigateur et du système d’un en-tête, et rien d’autre', function (?string $agent, ?string $attendu): void {
    expect(AppareilDeLAgent::decrire($agent))->toBe($attendu);
})->with([
    'Safari sur iPhone' => ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', 'Safari · iOS'],
    'Chrome sur iPhone' => ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1', 'Chrome · iOS'],
    'Firefox sur iPhone' => ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/140.0 Mobile/15E148 Safari/605.1.15', 'Firefox · iOS'],
    'Chrome sur Android' => ['Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Chrome · Android'],
    'Edge sur Windows' => ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Edge · Windows'],
    'Safari sur Mac' => ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', 'Safari · macOS'],
    'Firefox sur Linux' => ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox · Linux'],
    'agent inconnu' => ['curl/8.0', 'Autre · Autre'],
    'agent vide' => ['', null],
    'agent absent' => [null, null],
]);

it('ne reconnaît que ce que decrire() peut rendre, et rien d’autre', function (mixed $valeur, ?string $attendu): void {
    expect(AppareilDeLAgent::reconnaitre($valeur))->toBe($attendu);
})->with([
    'Safari · iOS' => ['Safari · iOS', 'Safari · iOS'],
    'Opera · Linux' => ['Opera · Linux', 'Opera · Linux'],
    'Autre · Autre' => ['Autre · Autre', 'Autre · Autre'],
    'navigateur inconnu' => ['Netscape · iOS', null],
    'système inconnu' => ['Safari · BeOS', null],
    'sans séparateur' => ['Safari iOS', null],
    'avec du texte autour' => ['Safari · iOS et plus', null],
    'un nombre' => [12, null],
    'null' => [null, null],
]);
