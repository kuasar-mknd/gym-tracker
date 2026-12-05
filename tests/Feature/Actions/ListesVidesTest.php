<?php

declare(strict_types=1);

use App\Actions\CreateWorkoutTemplateAction;
use App\Actions\Workouts\ReorderAction;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use App\Models\WorkoutTemplateLine;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;

it('cree un modele sans ligne quand la liste d exercices est vide', function (): void {
    $user = User::factory()->create();

    $template = app(CreateWorkoutTemplateAction::class)->execute($user, ['name' => 'Vide', 'exercises' => []]);

    expect(WorkoutTemplateLine::where('workout_template_id', $template->id)->count())->toBe(0);
});

it('ne range rien quand la ligne n a aucune serie', function (): void {
    $ligne = WorkoutLine::factory()->create(['workout_id' => Workout::factory()->create()->id]);

    $ecritures = 0;
    DB::listen(function (QueryExecuted $requete) use (&$ecritures): void {
        $ecritures += str_starts_with(strtolower($requete->sql), 'update') ? 1 : 0;
    });

    app(ReorderAction::class)->execute($ligne->sets(), [], 'sets');

    expect($ecritures)->toBe(0);
});
