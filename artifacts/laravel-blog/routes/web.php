<?php

use App\Http\Controllers\PostController;
use Illuminate\Support\Facades\Route;

Route::get('/', [PostController::class, 'home']);
Route::get('/posts', [PostController::class, 'index']);
Route::get('/posts/{id}', [PostController::class, 'show']);
Route::get('/authors/{author}', [PostController::class, 'author']);
Route::post('/posts', [PostController::class, 'store']);
Route::get('/admin/stats', [PostController::class, 'stats']);
Route::get('/api/posts', [PostController::class, 'feed']);
