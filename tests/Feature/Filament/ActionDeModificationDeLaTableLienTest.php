<?php

declare(strict_types=1);

use App\Filament\Resources\Workouts\Pages\ListWorkouts;
use App\Models\Workout;
use Filament\Actions\EditAction;
use Filament\Actions\Testing\TestAction;
use Livewire\Livewire;
use Tests\Support\FilamentAdminPanel;

/*
 * Depuis Filament 5.12.1, la modification d'une rangée du panneau, qui n'est
 * qu'un lien vers la page de modification, ne se monte plus par Livewire. Les
 * autres tests de la table l'ouvrent sous test (FilamentAdminPanel) ; celui-ci
 * garde la production telle qu'elle est : un lien, pas une fenêtre d'écriture.
 */
beforeEach(function (): void {
    $this->actingAs(FilamentAdminPanel::admin(FilamentAdminPanel::crudPermissions('Workout')), 'admin');
    EditAction::configureUsing(fn (EditAction $action): EditAction => $action->livewireClickHandlerEnabled(null), isImportant: true);
});

it('garde la modification d’une rangée comme un lien qui ne se monte pas', function (): void {
    $seance = Workout::factory()->create(['name' => 'Telle quelle']);

    $liste = Livewire::test(ListWorkouts::class)
        ->mountAction(TestAction::make('edit')->table($seance));

    expect($liste->get('mountedActions'))->toBe([]);

    $liste->callAction(TestAction::make('edit')->table($seance), ['name' => 'Par la table']);

    expect($seance->fresh()?->name)->toBe('Telle quelle');
});

it('envoie la rangée vers la page de modification', function (): void {
    $seance = Workout::factory()->create();

    Livewire::test(ListWorkouts::class)
        ->assertSeeHtml('/workouts/'.$seance->id.'/edit');
});
