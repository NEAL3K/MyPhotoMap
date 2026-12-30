<template><PeopleDialog @close="router.push('/gallery')" /></template>
<script setup lang="ts">
import { useRouter } from 'vue-router'
import PeopleDialog from '../components/people/PeopleDialog.vue'
const router = useRouter()
</script>
