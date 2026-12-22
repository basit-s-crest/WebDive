<?php

namespace App\Http\Controllers;

class PostController
{
    public function home() { return view('home'); }
    public function index() { return view('posts.index'); }
    public function show($id) { return view('posts.show', ['id' => $id]); }
    public function author($author) { return view('author', ['author' => $author]); }
    public function store() { return redirect('/posts'); }
    public function stats() { return view('stats'); }
    public function feed() { return []; }
}
