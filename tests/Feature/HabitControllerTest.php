<?php

declare(strict_types=1);

use App\Models\Habit;
use App\Models\HabitLog;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;

describe('HabitController Index', function (): void {
    it('allows an authenticated user to view their habits', function (): void {
        $user = User::factory()->create();

        Habit::factory()->count(3)->create(['user_id' => $user->id]);

        $response = $this->actingAs($user)->get(route('habits.index'));

        $response->assertOk()
            ->assertInertia(fn ($page) => $page
                ->component('Habits/Index')
                ->has('habits')
                ->has('weekDates')
                ->loadDeferredProps(fn ($page) => $page
                    ->has('stats.consistencyData')
                    ->has('stats.history')
                )
            );
    });

    it('prevents guests from viewing habits', function (): void {
        $response = $this->get(route('habits.index'));

        $response->assertRedirect(route('login'));
    });
});

describe('HabitController Store', function (): void {
    it('allows a user to create a habit', function (): void {
        $user = User::factory()->create();

        $habitData = [
            'name' => 'Drink Water',
            'description' => 'Drink 2L of water daily',
            'color' => 'bg-palette-bleu',
            'icon' => 'water_drop',
            'goal_times_per_week' => 7,
            'archived' => false,
        ];

        $response = $this->actingAs($user)->post(route('habits.store'), $habitData);

        $response->assertRedirect();
        $response->assertSessionHas('success', 'Habitude créée.');

        $this->assertDatabaseHas('habits', [
            'user_id' => $user->id,
            'name' => 'Drink Water',
            'goal_times_per_week' => 7,
        ]);
    });

    it('returns validation error if name is missing', function (): void {
        $user = User::factory()->create();

        $habitData = [
            'goal_times_per_week' => 7,
        ];

        $response = $this->actingAs($user)->post(route('habits.store'), $habitData);

        $response->assertInvalid(['name']);
        $this->assertDatabaseCount('habits', 0);
    });

    it('returns validation error if goal_times_per_week is invalid', function (): void {
        $user = User::factory()->create();

        $habitData = [
            'name' => 'Test Habit',
            'goal_times_per_week' => 8, // Over max 7
        ];

        $response = $this->actingAs($user)->post(route('habits.store'), $habitData);

        $response->assertInvalid(['goal_times_per_week']);
        $this->assertDatabaseCount('habits', 0);
    });
});

describe('HabitController Update', function (): void {
    it('allows a user to update their own habit', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);

        $updateData = [
            'name' => 'Updated Habit Name',
            'goal_times_per_week' => 5,
        ];

        $response = $this->actingAs($user)->put(route('habits.update', $habit), $updateData);

        $response->assertRedirect();
        $response->assertSessionHas('success', 'Habitude mise à jour.');

        $this->assertDatabaseHas('habits', [
            'id' => $habit->id,
            'name' => 'Updated Habit Name',
            'goal_times_per_week' => 5,
        ]);
    });

    it('returns validation error if updated goal_times_per_week is invalid', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);

        $updateData = [
            'goal_times_per_week' => 0, // Under min 1
        ];

        $response = $this->actingAs($user)->put(route('habits.update', $habit), $updateData);

        $response->assertInvalid(['goal_times_per_week']);
    });

    it('prevents a user from updating another user\'s habit', function (): void {
        $user = User::factory()->create();

        $otherUser = User::factory()->create();
        $habit = Habit::factory()->create(['user_id' => $otherUser->id]);

        $updateData = [
            'name' => 'Hacked Habit',
        ];

        $response = $this->actingAs($user)->put(route('habits.update', $habit), $updateData);

        $response->assertNotFound();

        $this->assertDatabaseMissing('habits', [
            'id' => $habit->id,
            'name' => 'Hacked Habit',
        ]);
    });
});

describe('HabitController Destroy', function (): void {
    it('allows a user to delete their own habit', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);

        $response = $this->actingAs($user)->delete(route('habits.destroy', $habit));

        $response->assertRedirect();
        $response->assertSessionHas('success', 'Habitude supprimée.');

        $this->assertDatabaseMissing('habits', [
            'id' => $habit->id,
        ]);
    });

    it('prevents a user from deleting another user\'s habit', function (): void {
        $user = User::factory()->create();

        $otherUser = User::factory()->create();
        $habit = Habit::factory()->create(['user_id' => $otherUser->id]);

        $response = $this->actingAs($user)->delete(route('habits.destroy', $habit));

        $response->assertNotFound();

        $this->assertDatabaseHas('habits', [
            'id' => $habit->id,
        ]);
    });
});

describe('HabitController Toggle', function (): void {
    it('creates a log if it does not exist for the date (checks the habit)', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);
        $date = Carbon::today()->format('Y-m-d');

        $response = $this->actingAs($user)->post(route('habits.toggle', $habit), [
            'date' => $date,
        ]);

        $response->assertRedirect();

        $this->assertDatabaseHas('habit_logs', [
            'habit_id' => $habit->id,
            'date' => $date,
        ]);
    });

    it('ne répond pas 500 quand deux appuis sur la même case se croisent', function (): void {
        $compte = User::factory()->create();
        $habit = Habit::factory()->create(['user_id' => $compte->id]);
        $date = Carbon::today()->format('Y-m-d');
        $croisee = false;

        // Le second appui a lu « pas de suivi » avant que le premier n'écrive le sien.
        DB::listen(function (QueryExecuted $requete) use (&$croisee, $habit, $date): void {
            if (! $croisee && str_starts_with($requete->sql, 'select') && str_contains($requete->sql, 'habit_logs')) {
                $croisee = true;
                DB::table('habit_logs')->insert([
                    'habit_id' => $habit->id,
                    'user_id' => $habit->user_id,
                    'date' => $date,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        $this->actingAs($compte)->post(route('habits.toggle', $habit), ['date' => $date])->assertRedirect();

        expect($croisee)->toBeTrue();
        $this->assertDatabaseHas('habit_logs', ['habit_id' => $habit->id, 'date' => $date]);
    });

    it('deletes a log if it exists for the date (unchecks the habit)', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);
        $date = Carbon::today()->format('Y-m-d');

        HabitLog::create([
            'habit_id' => $habit->id,
            'date' => $date,
        ]);

        $response = $this->actingAs($user)->post(route('habits.toggle', $habit), [
            'date' => $date,
        ]);

        $response->assertRedirect();

        $this->assertDatabaseMissing('habit_logs', [
            'habit_id' => $habit->id,
            'date' => $date,
        ]);
    });

    it('returns validation error for toggle if date is missing or invalid', function (): void {
        $user = User::factory()->create();

        $habit = Habit::factory()->create(['user_id' => $user->id]);

        $response = $this->actingAs($user)->post(route('habits.toggle', $habit), [
            'date' => 'invalid-date-string',
        ]);

        $response->assertInvalid(['date']);
    });

    it('prevents a user from toggling another user\'s habit', function (): void {
        $user = User::factory()->create();

        $otherUser = User::factory()->create();
        $habit = Habit::factory()->create(['user_id' => $otherUser->id]);
        $date = Carbon::today()->format('Y-m-d');

        $response = $this->actingAs($user)->post(route('habits.toggle', $habit), [
            'date' => $date,
        ]);

        $response->assertNotFound();

        expect(\App\Models\HabitLog::where('habit_id', $habit->id)->exists())->toBeFalse();
    });
});
