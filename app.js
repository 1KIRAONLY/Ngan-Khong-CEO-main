  // Import dependencies
  const express = require('express');
  const http = require('http'); // Import http module
  const { WebSocketServer } = require('ws'); // Import WebSocket server
  const jwt = require('jsonwebtoken'); // To verify JWT tokens
  const mongoose = require('mongoose');
  const dotenv = require('dotenv');
  const cors = require('cors');
  const path = require('path');

  // Load environment variables from .env file
  dotenv.config();

  // Force unbuffered output
  process.stdout._handle.setBlocking(true);
  process.stderr._handle.setBlocking(true);
  if (!process.env.JWT_SECRET) {
    console.error("FATAL ERROR: JWT_SECRET is not defined.");
    process.exit(1);
  }

  // Initialize the Express app
  const app = express();

  // Middleware
  app.use(cors()); // Enable Cross-Origin Resource Sharing
  app.use(express.json()); // Parse incoming JSON requests
  app.use(express.urlencoded({ extended: true })); // Parse URL-encoded data (form submissions)
  app.use(express.static(path.join(__dirname, 'public'))); // Serve static files like images, CSS, JS

  // Create an HTTP server from the Express app
  const server = http.createServer(app);

  // Connect to MongoDB
  mongoose.connect(process.env.MONGO_URI)
    .then(() => {
      console.log('MongoDB connected successfully');
    })
    .catch((err) => {
      console.error('MongoDB connection error:', err);
    });

  // Import routes for restaurant, authentication, and reviews
  const restaurantRoutes = require('./routes/restaurantRoutes');
  const authRoutes = require('./routes/authRoutes');
  const reviewRoutes = require('./routes/reviewRoutes');

  // Use routes
  app.use('/api/restaurant', restaurantRoutes); // Route for restaurant-related actions
  app.use('/api/auth', authRoutes); // Route for authentication (login/signup)
  app.use('/api/review', reviewRoutes); // Route for review-related actions

  // Serve frontend HTML for the homepage
  app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'index.html')); // Main page of the app
  });

  // Serve frontend HTML for adding a restaurant
  app.get('/add', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'addRestaurant.html'));
  });

  // Serve frontend HTML for editing a restaurant
  app.get('/edit/:id', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'editRestaurant.html'));
  });

  // Serve frontend HTML for restaurant details
  app.get('/restaurant/:id', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'restaurantDetails.html'));
  });

  // Serve frontend HTML for reviewing a restaurant
  app.get('/review/:id', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'review.html'));
  });

  // Serve frontend HTML for login
  app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'login.html'));
  });

  // Serve frontend HTML for register
  app.get('/register', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'register.html'));
  });

  // Serve frontend HTML for profile
  app.get('/profile', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'profile.html'));
  });

  // Serve frontend HTML for Admin Panel
  app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'admin.html'));
  });

  // Error handling middleware (404 and other errors)
  app.use((req, res, next) => {
    const error = new Error('Not Found');
    error.status = 404;
    next(error); // Pass error to next middleware
  });

  // Global error handler
  app.use((err, req, res, next) => {
    res.status(err.status || 500);
    res.json({
      message: err.message,
      error: process.env.NODE_ENV === 'development' ? err : {}, // Show detailed error in development mode
    });
  });

  // Start the server
  const PORT = process.env.PORT || 3001; // Use the port specified in .env or default to 3001
  server.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });

  // --- WebSocket Server Setup ---
  const wss = new WebSocketServer({ server });

  // A Map to store clients for each restaurant chat room
  // Map<restaurantId, Set<WebSocket>>
  const chatRooms = new Map();

  // Set up a heartbeat to keep connections alive and clean up dead ones.
  const interval = setInterval(function ping() {
    wss.clients.forEach(function each(ws) {
      if (ws.isAlive === false) {
        // The client did not respond to the last ping in time, so terminate the connection.
        return ws.terminate();
      }
      // Assume the connection is dead, and wait for a pong to prove it's alive.
      ws.isAlive = false;
      ws.ping(); // Send a ping. The client's browser will automatically send a pong.
    });
  }, 30000); // Run every 30 seconds

  // When the server is shutting down, clean up the heartbeat interval.
  server.on('close', () => {
    clearInterval(interval);
  });

  wss.on('connection', (ws) => {
    console.log('WebSocket client connected');
    ws.isAlive = true; // Mark the connection as alive initially.
    ws.on('pong', () => { ws.isAlive = true; }); // A pong response means the connection is still alive.

    // This function will be called when a message is received from a client
    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message);

        // Handle different message types
        if (data.type === 'join' && data.token && data.restaurantId) {
          // When a user joins a chat room
          jwt.verify(data.token, process.env.JWT_SECRET, (err, decoded) => {
            if (err) {
              return ws.close(1008, 'Invalid token');
            }
            // Associate user and restaurant info with this specific WebSocket connection
            ws.userId = decoded.id;
            ws.restaurantId = data.restaurantId;

            // Create a room if it doesn't exist
            if (!chatRooms.has(ws.restaurantId)) {
              chatRooms.set(ws.restaurantId, new Set());
            }
            // Add the client to the room
            chatRooms.get(ws.restaurantId).add(ws);

            console.log(`User ${ws.userId} joined room for restaurant ${ws.restaurantId}`);
          });
        } else if (data.type === 'message' && data.text) {
          // When a user sends a message
          // Ensure the user has joined a room before sending messages
          if (!ws.userId || !data.restaurantId) {
            return;
          }

          const room = chatRooms.get(data.restaurantId);
          if (room) {
            const messageToSend = JSON.stringify({
              text: data.text, // The message content
              senderId: ws.userId, // The ID of the user who sent it
            });

            // Broadcast the message to every client in the same room
            room.forEach(client => {
              if (client.readyState === ws.OPEN) {
                client.send(messageToSend);
              }
            });
          }
        }
      } catch (e) {
        console.error('WebSocket: Failed to process message', e);
      }
    });

    ws.on('close', () => {
      console.log('WebSocket client disconnected');
      // If the client was in a room, remove them
      if (ws.restaurantId && chatRooms.has(ws.restaurantId)) {
        chatRooms.get(ws.restaurantId).delete(ws);
      }
    });

    ws.on('error', (error) => console.error('WebSocket error:', error));
  });