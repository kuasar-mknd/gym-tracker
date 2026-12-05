<?php

declare(strict_types=1);

use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;

use function Pest\Laravel\actingAs;

it('can delete its own workout', function (): void {
    $user = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $user->id]);
    $line = WorkoutLine::factory()->create(['workout_id' => $workout->id]);
    Set::factory()->create(['workout_line_id' => $line->id]);

    actingAs($user)
        ->delete(route('workouts.destroy', $workout))
        ->assertRedirect(route('workouts.index'));

    $this->assertDatabaseMissing('workouts', ['id' => $workout->id]);
    $this->assertDatabaseMissing('workout_lines', ['id' => $line->id]);
});

it('cannot delete someone else\'s workout', function (): void {
    $user = User::factory()->create();
    $otherUser = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $otherUser->id]);

    actingAs($user)
        ->delete(route('workouts.destroy', $workout))
        ->assertNotFound();

    $this->assertDatabaseHas('workouts', ['id' => $workout->id]);
});

it('can update its workout date and name', function (): void {
    $user = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $user->id]);
    $newDate = '2025-01-01 10:00:00';
    $newName = 'New Workout Name';

    actingAs($user)
        ->patch(route('workouts.update', $workout), [
            'started_at' => $newDate,
            'name' => $newName,
        ])
        ->assertRedirect();

    $this->assertDatabaseHas('workouts', [
        'id' => $workout->id,
        'started_at' => $newDate,
        'name' => $newName,
    ]);
});

it('cannot update someone else\'s workout', function (): void {
    $user = User::factory()->create();
    $otherUser = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $otherUser->id]);
    $oldName = $workout->name;

    actingAs($user)
        ->patch(route('workouts.update', $workout), [
            'name' => 'Trying to steal and rename',
        ])
        ->assertNotFound();

    $this->assertDatabaseHas('workouts', [
        'id' => $workout->id,
        'name' => $oldName,
    ]);
});

it('validates workout started_at date format', function (): void {
    $user = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $user->id]);

    actingAs($user)
        ->patch(route('workouts.update', $workout), [
            'started_at' => 'not-a-date',
        ])
        ->assertSessionHasErrors(['started_at']);
});

it('can update workout notes', function (): void {
    $user = User::factory()->create();
    $workout = Workout::factory()->create(['user_id' => $user->id]);
    $newNotes = 'These are some updated notes.';

    actingAs($user)
        ->patch(route('workouts.update', $workout), [
            'notes' => $newNotes,
        ])
        ->assertRedirect();

    $this->assertDatabaseHas('workouts', [
        'id' => $workout->id,
        'notes' => $newNotes,
    ]);
});
