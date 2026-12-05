<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Models\User;
use App\Models\WaterLog;

it('can display the water tracker page', function (): void {
    $user = User::factory()->create();
    $response = $this->actingAs($user)->get(route('tools.water.index'));

    $response->assertStatus(200);
});

it('can store a new water log entry', function (): void {
    $user = User::factory()->create();
    $amount = 500;
    $consumedAt = now()->toDateTimeString();

    $response = $this->actingAs($user)->post(route('tools.water.store'), [
        'amount' => $amount,
        'consumed_at' => $consumedAt,
    ]);

    $response->assertRedirect();
    $this->assertDatabaseHas('water_logs', [
        'user_id' => $user->id,
        'amount' => $amount,
        'consumed_at' => $consumedAt,
    ]);
});

it('fails validation if consumed_at is not provided', function (): void {
    $user = User::factory()->create();
    $amount = 300;

    $response = $this->actingAs($user)->post(route('tools.water.store'), [
        'amount' => $amount,
    ]);

    $response->assertSessionHasErrors('consumed_at');
});

it('validates amount and consumed_at when storing a water log', function (): void {
    $user = User::factory()->create();
    $response = $this->actingAs($user)->post(route('tools.water.store'), []);

    $response->assertStatus(302);
    $response->assertSessionHasErrors(['amount', 'consumed_at']);
});

it('can delete a water log entry', function (): void {
    $user = User::factory()->create();
    $waterLog = WaterLog::factory()->create([
        'user_id' => $user->id,
    ]);

    $response = $this->actingAs($user)->delete(route('tools.water.destroy', $waterLog));

    $response->assertRedirect();
    $this->assertDatabaseMissing('water_logs', [
        'id' => $waterLog->id,
    ]);
});

it('cannot delete another users water log entry', function (): void {
    $user = User::factory()->create();
    $otherUser = User::factory()->create();
    $waterLog = WaterLog::factory()->create([
        'user_id' => $otherUser->id,
    ]);

    $response = $this->actingAs($user)->delete(route('tools.water.destroy', $waterLog));

    $response->assertNotFound();
    $this->assertDatabaseHas('water_logs', [
        'id' => $waterLog->id,
    ]);
});

it('redirects unauthenticated users', function (): void {
    $response = $this->get(route('tools.water.index'));
    $response->assertRedirect(route('login'));

    $response = $this->post(route('tools.water.store'), []);
    $response->assertRedirect(route('login'));

    $waterLog = WaterLog::factory()->create();
    $response = $this->delete(route('tools.water.destroy', $waterLog));
    $response->assertRedirect(route('login'));
});
